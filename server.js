const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const WebSocket = require("ws");
const { createClock, configureClock, snapshot, expire, afterMove, deadline } = require("./src/clock.cjs");

const PORT = Number(process.env.PORT || 3000);
const CLIENT = path.join(__dirname, "client", "index.html");
const rooms = new Map();

const {seatFor,reserve}=require("./src/seats.cjs");
const {makeState,makeMove,status:gameStatus,validSetup,mode} = require("./client/engine.js");
function publicState(room){return room.state;}

function code(){
  return crypto.randomBytes(4).toString("hex").toUpperCase();
}

function send(ws,obj){
  if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(obj));
}

function broadcast(room,obj){
  for(const p of [room.white,room.black])if(p)send(p.ws,obj);
}

function roomStatus(room){
  return room.clock.flagged ? {over:true,flagged:room.clock.flagged} : gameStatus(room.state);
}

function clockState(room){
  return {clock:snapshot(room.clock,room.state.turn),gameOver:roomStatus(room).over};
}

function expireRoom(room,now=Date.now()){
  if(!expire(room.clock,room.state.turn,now))return false;
  clearTimeout(room.timer);
  broadcast(room,{type:"state",state:publicState(room),...clockState(room)});
  return true;
}

function scheduleClock(room){
  clearTimeout(room.timer);
  const due=deadline(room.clock,room.state.turn);
  if(due===null)return;
  room.timer=setTimeout(()=>{
    if(!expireRoom(room))scheduleClock(room);
  },Math.max(1,Math.ceil(due-Date.now())));
  room.timer.unref();
}

function notifyRoom(room){
  if(room.white)send(room.white.ws,{type:"opponent",connected:!!room.black});
  if(room.black)send(room.black.ws,{type:"opponent",connected:!!room.white});
}

function attachPlayer(ws,room,color){
  expireRoom(room);
  const token=reserve(room,color,()=>crypto.randomUUID());
  const seat=color==="w"?"white":"black",previous=room[seat]?.ws;
  room[seat]={ws,color};
  if(previous&&previous!==ws)previous.close(4001,"Reconnected");

  send(ws,{
    type:"room",room:room.id,color,token,
    opponentConnected:!!(color==="w"?room.black:room.white),
    state:publicState(room),...clockState(room)
  });
  notifyRoom(room);
}

function newRoom(control,variant,index){
  let id;
  do{id=code()}while(rooms.has(id));
  const room={id,state:makeState(variant,index),clock:createClock(control),white:null,black:null,seats:{w:null,b:null},timer:null};
  rooms.set(id,room);
  return room;
}

function handleMessage(ws,msg){
  if(!msg||typeof msg!=="object")return;

  if(msg.type==="create"){
    if(ws.roomId)return send(ws,{type:"error",message:"Вы уже находитесь в комнате."});
    const variant=msg.variant??"custom",index=msg.chess960Index??(variant==="960"?518:null);
    if(!validSetup(variant,index))return send(ws,{type:"error",message:"Некорректный режим игры."});
    const room=newRoom(msg.clock,variant,index);
    ws.roomId=room.id;
    attachPlayer(ws,room,"w");
    return;
  }

  if(msg.type==="join"){
    if(ws.roomId)return send(ws,{type:"error",message:"Вы уже находитесь в комнате."});
    const id=String(msg.room||"").toUpperCase();
    const room=rooms.get(id);
    if(!room)return send(ws,{type:"error",message:"Комната не найдена."});
    const color=seatFor(room,msg.token);
    if(!color)return send(ws,{type:"error",message:"Место занято или недействительный ключ игрока."});
    ws.roomId=id;
    attachPlayer(ws,room,color);
    return;
  }

  const room=rooms.get(ws.roomId);
  if(!room)return send(ws,{type:"error",message:"Сначала создайте или подключитесь к комнате."});

  const playerColor=room.white?.ws===ws?"w":room.black?.ws===ws?"b":null;
  if(!playerColor)return send(ws,{type:"error",message:"Игрок не зарегистрирован."});

  if(msg.type==="reset"){
    room.state=makeState(mode(room.state),room.state.chess960Index??undefined);
    room.clock=createClock(room.clock);
    scheduleClock(room);
    broadcast(room,{type:"reset",state:publicState(room),...clockState(room),opponentConnected:!!(room.white&&room.black)});
    return;
  }

  const receivedAt=Date.now();
  expireRoom(room,receivedAt);
  if(msg.type==="clock")return send(ws,{type:"clock",...clockState(room)});
  if(msg.type==="clockControl"){
    const next=configureClock(room.state,playerColor,msg.clock,receivedAt);
    if(!next)return send(ws,{type:"error",message:"Контроль времени может изменить только создатель комнаты до первого хода.",...clockState(room)});
    room.clock=next;scheduleClock(room);
    broadcast(room,{type:"clock",...clockState(room)});return;
  }
  if(msg.type!=="move")return;

  if(!room.white||!room.black)return send(ws,{type:"error",message:"Ожидаем второго игрока."});
  if(room.state.turn!==playerColor)return send(ws,{type:"error",message:"Сейчас ход соперника."});
  if(roomStatus(room).over)return send(ws,{type:"error",message:"Партия уже завершена."});

  const result=makeMove(room.state,msg.from,msg.to,msg.promotion??null);
  if(!result)return send(ws,{type:"error",message:"Недопустимый ход."});
  room.state=result.state;

  const st=roomStatus(room);
  afterMove(room.clock,playerColor,st.over,receivedAt);
  scheduleClock(room);
  broadcast(room,{
    type:"state",
    state:publicState(room),
    lastMove:{
      by:playerColor,
      capture:result.capture,
      special:result.special
    },
    ...clockState(room)
  });
}

const server=http.createServer((req,res)=>{
  const url=new URL(req.url,`http://${req.headers.host||"localhost"}`);
  if(url.pathname==="/health"){
    res.writeHead(200,{"Content-Type":"application/json"});
    return res.end(JSON.stringify({ok:true,rooms:rooms.size}));
  }
  if(url.pathname.startsWith("/Images/")){
    const relativePath=decodeURIComponent(url.pathname.slice(1));
    const imagePath=path.resolve(__dirname,"client",relativePath);
    const imagesRoot=path.resolve(__dirname,"client","Images")+path.sep;
    if(!imagePath.startsWith(imagesRoot)||!/[.](png|svg)$/i.test(imagePath)){
      res.writeHead(404);return res.end("Not found");
    }
    fs.readFile(imagePath,(err,data)=>{
      if(err){res.writeHead(404);return res.end("Not found");}
      const type=imagePath.toLowerCase().endsWith(".svg")?"image/svg+xml":"image/png";
      res.writeHead(200,{"Content-Type":type,"Cache-Control":"no-cache"});
      res.end(data);
    });
    return;
  }
  if(url.pathname==="/engine.js"){
    fs.readFile(path.join(__dirname,"client","engine.js"),(err,data)=>{
      if(err){res.writeHead(500);return res.end("Failed to load engine");}
      res.writeHead(200,{"Content-Type":"text/javascript; charset=utf-8"});res.end(data);
    });return;
  }
  if(url.pathname==="/"||url.pathname==="/index.html"){
    fs.readFile(CLIENT,(err,data)=>{
      if(err){res.writeHead(500);return res.end("Failed to load client");}
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
      res.end(data);
    });
    return;
  }
  res.writeHead(404);res.end("Not found");
});

const wss=new WebSocket.Server({server,path:"/ws"});
wss.on("connection",ws=>{
  ws.on("message",raw=>{
    try{handleMessage(ws,JSON.parse(raw.toString()))}
    catch(err){send(ws,{type:"error",message:"Ошибка обработки запроса."});}
  });
  ws.on("close",()=>{
    const id=ws.roomId;
    if(!id)return;
    const room=rooms.get(id);
    if(!room)return;
    if(room.white?.ws===ws)room.white=null;
    if(room.black?.ws===ws)room.black=null;
    notifyRoom(room);
    // Keep the room for reconnection / second player for a while.
    if(!room.white&&!room.black)setTimeout(()=>{if(!room.white&&!room.black){clearTimeout(room.timer);rooms.delete(id)}},30*60*1000);
  });
});

server.listen(PORT,()=>console.log(`Chess server running at http://localhost:${PORT}`));
