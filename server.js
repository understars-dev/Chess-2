const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const WebSocket = require("ws");
const { createClock, snapshot, expire, afterMove, deadline } = require("./src/clock.cjs");

const PORT = Number(process.env.PORT || 3000);
const CLIENT = path.join(__dirname, "client", "index.html");
const rooms = new Map();

const FILES = "abcdefghi";

function inside(r,c){ return r>=0&&r<9&&c>=0&&c<9; }
function opp(c){ return c==="w"?"b":"w"; }
function name(r,c){ return FILES[c]+(9-r); }

function initialBoard(){
  const b=Array.from({length:9},()=>Array(9).fill(null));
  const back=["r","n","b","q","k","c","b","n","r"];
  for(let c=0;c<9;c++){
    b[0][c]={color:"b",type:back[c]};
    b[1][c]={color:"b",type:"p"};
    b[7][c]={color:"w",type:"p"};
    b[8][c]={color:"w",type:back[c]};
  }
  return b;
}

function clone(s){
  return {
    board:s.board.map(r=>r.map(p=>p?{...p}:null)),
    turn:s.turn,
    castling:{...s.castling},
    enPassant:s.enPassant?{...s.enPassant}:null,
    halfmove:s.halfmove,
    fullmove:s.fullmove
  };
}

function king(s,col){
  for(let r=0;r<9;r++)for(let c=0;c<9;c++)
    if(s.board[r][c]?.color===col&&s.board[r][c]?.type==="k") return {r,c};
  return null;
}

function attacked(s,r,c,by){
  const b=s.board, pr=by==="w"?r+1:r-1;

  for(const dc of[-1,1])
    if(inside(pr,c+dc)&&b[pr][c+dc]?.color===by&&b[pr][c+dc]?.type==="p") return true;

  for(const [dr,dc] of[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]){
    const R=r+dr,C=c+dc;
    if(inside(R,C)&&b[R][C]?.color===by&&b[R][C]?.type==="n") return true;
  }

  for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++)
    if((dr||dc)&&inside(r+dr,c+dc)&&b[r+dr][c+dc]?.color===by&&b[r+dr][c+dc]?.type==="k") return true;

  // Commander: attacks exactly two squares in any direction, jumping the middle.
  for(let dr=-2;dr<=2;dr++)for(let dc=-2;dc<=2;dc++){
    if(Math.max(Math.abs(dr),Math.abs(dc))!==2) continue;
    const R=r+dr,C=c+dc;
    if(inside(R,C)&&b[R][C]?.color===by&&b[R][C]?.type==="c") return true;
  }

  for(const [dirs,types] of[
    [[[-1,0],[1,0],[0,-1],[0,1]],["r","q"]],
    [[[-1,-1],[-1,1],[1,-1],[1,1]],["b","q"]]
  ]){
    for(const [dr,dc] of dirs){
      let R=r+dr,C=c+dc;
      while(inside(R,C)){
        const p=b[R][C];
        if(p){
          if(p.color===by&&types.includes(p.type)) return true;
          break;
        }
        R+=dr;C+=dc;
      }
    }
  }
  return false;
}

function inCheck(s,col){
  const k=king(s,col);
  return !k || attacked(s,k.r,k.c,opp(col));
}

function pseudo(s,r,c){
  const p=s.board[r][c], m=[];
  if(!p)return m;
  const add=(R,C,e={})=>{
    if(!inside(R,C))return;
    const t=s.board[R][C];
    if(!t)m.push({r:R,c:C,...e});
    else if(t.color!==p.color&&t.type!=="k")m.push({r:R,c:C,...e,capture:true});
  };

  if(p.type==="p"){
    const d=p.color==="w"?-1:1,start=p.color==="w"?7:1;
    if(inside(r+d,c)&&!s.board[r+d][c]){
      m.push({r:r+d,c});
      if(r===start&&!s.board[r+2*d][c])m.push({r:r+2*d,c,doublePawn:true});
    }
    for(const dc of[-1,1]){
      const R=r+d,C=c+dc;
      if(!inside(R,C))continue;
      const t=s.board[R][C];
      if(t&&t.color!==p.color&&t.type!=="k")m.push({r:R,c:C,capture:true});
      if(s.enPassant?.r===R&&s.enPassant?.c===C)m.push({r:R,c:C,capture:true,enPassant:true});
    }
  }else if(p.type==="n"){
    for(const[dr,dc]of[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]])add(r+dr,c+dc);
  }else if(["b","r","q"].includes(p.type)){
    const dirs=[];
    if(["b","q"].includes(p.type))dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
    if(["r","q"].includes(p.type))dirs.push([-1,0],[1,0],[0,-1],[0,1]);
    for(const[dr,dc]of dirs){
      let R=r+dr,C=c+dc;
      while(inside(R,C)){
        const t=s.board[R][C];
        if(!t)m.push({r:R,c:C});
        else{if(t.color!==p.color&&t.type!=="k")m.push({r:R,c:C,capture:true});break}
        R+=dr;C+=dc;
      }
    }
  }else if(p.type==="c"){
    // Jump two in any direction.
    for(let dr=-2;dr<=2;dr++)for(let dc=-2;dc<=2;dc++){
      if(Math.max(Math.abs(dr),Math.abs(dc))!==2)continue;
      add(r+dr,c+dc,{commanderJump:true});
    }
    // Swap with adjacent non-king piece.
    for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++){
      if(!dr&&!dc)continue;
      const R=r+dr,C=c+dc;
      if(!inside(R,C))continue;
      const t=s.board[R][C];
      if(t&&t.type!=="k")m.push({r:R,c:C,commanderSwap:true,capture:t.color!==p.color});
    }
  }else if(p.type==="k"){
    for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++)if(dr||dc)add(r+dr,c+dc);
    const row=p.color==="w"?8:0,e=opp(p.color);
    if(r===row&&c===4&&!inCheck(s,p.color)){
      const ks=p.color==="w"?s.castling.wK:s.castling.bK;
      if(ks&&!s.board[row][5]&&!s.board[row][6]&&s.board[row][7]?.type==="c"&&s.board[row][7]?.color===p.color
        &&!attacked(s,row,5,e)&&!attacked(s,row,6,e))m.push({r:row,c:6,castle:"K"});
      const qs=p.color==="w"?s.castling.wQ:s.castling.bQ;
      if(qs&&!s.board[row][1]&&!s.board[row][2]&&!s.board[row][3]&&s.board[row][0]?.type==="r"&&s.board[row][0]?.color===p.color
        &&!attacked(s,row,3,e)&&!attacked(s,row,2,e))m.push({r:row,c:2,castle:"Q"});
    }
  }
  return m;
}

function apply(s,from,m,promo=null){
  const n=clone(s), p=n.board[from.r][from.c], target=n.board[m.r][m.c];
  n.board[from.r][from.c]=null;
  n.enPassant=null;

  if(m.enPassant)n.board[from.r][m.c]=null;

  if(m.commanderSwap){
    n.board[m.r][m.c]={...p};
    n.board[from.r][from.c]={...target};
  }else{
    n.board[m.r][m.c]={...p};
    if(promo)n.board[m.r][m.c].type=promo;
  }

  if(m.doublePawn)n.enPassant={r:(from.r+m.r)/2,c:from.c};

  if(m.castle){
    const row=from.r;
    if(m.castle==="K"){
      n.board[row][5]=n.board[row][7];
      n.board[row][7]=null;
    }else{
      n.board[row][3]=n.board[row][0];
      n.board[row][0]=null;
    }
  }

  if(p.type==="k"){
    if(p.color==="w")n.castling.wK=n.castling.wQ=false;
    else n.castling.bK=n.castling.bQ=false;
  }
  if(p.type==="r"){
    if(from.r===8&&from.c===0)n.castling.wQ=false;
    if(from.r===8&&from.c===8)n.castling.wK=false;
    if(from.r===0&&from.c===0)n.castling.bQ=false;
    if(from.r===0&&from.c===8)n.castling.bK=false;
  }
  if(p.type==="c"){
    if(from.r===8&&from.c===8)n.castling.wK=false;
    if(from.r===0&&from.c===8)n.castling.bK=false;
  }
  if(target?.type==="r"){
    if(m.r===8&&m.c===0)n.castling.wQ=false;
    if(m.r===8&&m.c===8)n.castling.wK=false;
    if(m.r===0&&m.c===0)n.castling.bQ=false;
    if(m.r===0&&m.c===8)n.castling.bK=false;
  }
  if(target?.type==="c"){
    if(m.r===8&&m.c===8)n.castling.wK=false;
    if(m.r===0&&m.c===8)n.castling.bK=false;
  }

  n.turn=opp(s.turn);
  if(s.turn==="b")n.fullmove++;
  n.halfmove=(p.type==="p"||target||m.enPassant)?0:s.halfmove+1;
  return n;
}

function legal(s,r,c){
  const p=s.board[r][c];
  if(!p||p.color!==s.turn)return[];
  return pseudo(s,r,c).filter(m=>!inCheck(apply(s,{r,c},m),p.color));
}

function all(s,col=s.turn){
  const old=s.turn;s.turn=col;const out=[];
  for(let r=0;r<9;r++)for(let c=0;c<9;c++)
    if(s.board[r][c]?.color===col)
      for(const m of legal(s,r,c))out.push({from:{r,c},to:m});
  s.turn=old;return out;
}

function materialDraw(s){
  const x=[];
  for(let r=0;r<9;r++)for(let c=0;c<9;c++){
    const p=s.board[r][c];
    if(p&&p.type!=="k")x.push({p,r,c});
  }
  if(!x.length)return true;
  if(x.some(z=>["p","q","r","c"].includes(z.p.type)))return false;
  if(x.length===1)return true;
  if(x.every(z=>z.p.type==="b")){
    const v=x.map(z=>(z.r+z.c)%2);
    return v.every(q=>q===v[0]);
  }
  return false;
}

function key(s){
  let b="";
  for(let r=0;r<9;r++)for(let c=0;c<9;c++){
    const p=s.board[r][c];
    b+=p?p.color+p.type:"--";
  }
  return b+"|"+s.turn+"|"+
    Object.entries(s.castling).filter(x=>x[1]).map(x=>x[0]).join(",")+"|"+
    (s.enPassant?name(s.enPassant.r,s.enPassant.c):"-");
}

function gameStatus(s){
  const moves=all(s), ch=inCheck(s,s.turn);
  if(!moves.length)return {over:true,text:ch?`Мат — ${s.turn==="w"?"чёрные":"белые"} победили`:"Пат — ничья"};
  if(materialDraw(s))return {over:true,text:"Ничья — недостаточно материала"};
  const k=key(s);
  if(s.positions.filter(x=>x===k).length>=3)return {over:true,text:"Ничья — троекратное повторение позиции"};
  if(s.halfmove>=100)return {over:true,text:"Ничья — правило 50 ходов"};
  return {over:false,text:ch?"Шах":`Ход ${s.turn==="w"?"белых":"чёрных"}`};
}

function makeState(){
  const s={
    board:initialBoard(),turn:"w",
    castling:{wK:true,wQ:true,bK:true,bQ:true},
    enPassant:null,halfmove:0,fullmove:1,history:[],positions:[]
  };
  s.positions.push(key(s));
  return s;
}

function san(s,from,m,promo,next){
  const p=s.board[from.r][from.c], target=s.board[m.r][m.c];
  let out="";
  if(m.castle)out=m.castle==="K"?"O-O":"O-O-O";
  else if(m.commanderSwap)out="C↔"+name(m.r,m.c);
  else if(p.type==="c")out="C"+name(m.r,m.c);
  else{
    const cap=!!target||m.enPassant;
    out+=p.type==="p"?(cap?FILES[from.c]:""):(p.type==="n"?"N":p.type.toUpperCase());
    if(cap)out+="x";
    out+=name(m.r,m.c);
    if(promo)out+="="+promo.toUpperCase();
  }
  if(inCheck(next,next.turn))out+=all(next,next.turn).length?"+":"#";
  return out;
}

function publicState(room){
  return {
    board:room.state.board,
    turn:room.state.turn,
    castling:room.state.castling,
    enPassant:room.state.enPassant,
    halfmove:room.state.halfmove,
    fullmove:room.state.fullmove,
    history:room.state.history,
    positions:room.state.positions
  };
}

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
  const player={ws,color};
  if(color==="w")room.white=player;else room.black=player;

  send(ws,{
    type:"room",room:room.id,color,
    opponentConnected:!!(color==="w"?room.black:room.white),
    state:publicState(room),...clockState(room)
  });
  notifyRoom(room);
}

function newRoom(control){
  let id;
  do{id=code()}while(rooms.has(id));
  const room={id,state:makeState(),clock:createClock(control),white:null,black:null,timer:null};
  rooms.set(id,room);
  return room;
}

function validPromotion(p){
  return ["q","r","b","n"].includes(p);
}

function handleMessage(ws,msg){
  if(!msg||typeof msg!=="object")return;

  if(msg.type==="create"){
    if(ws.roomId)return send(ws,{type:"error",message:"Вы уже находитесь в комнате."});
    const room=newRoom(msg.clock);
    ws.roomId=room.id;
    attachPlayer(ws,room,"w");
    return;
  }

  if(msg.type==="join"){
    if(ws.roomId)return send(ws,{type:"error",message:"Вы уже находитесь в комнате."});
    const id=String(msg.room||"").toUpperCase();
    const room=rooms.get(id);
    if(!room)return send(ws,{type:"error",message:"Комната не найдена."});
    if(room.white&&room.black)return send(ws,{type:"error",message:"Комната уже заполнена."});
    ws.roomId=id;
    attachPlayer(ws,room,room.white?"b":"w");
    return;
  }

  const room=rooms.get(ws.roomId);
  if(!room)return send(ws,{type:"error",message:"Сначала создайте или подключитесь к комнате."});

  const playerColor=room.white?.ws===ws?"w":room.black?.ws===ws?"b":null;
  if(!playerColor)return send(ws,{type:"error",message:"Игрок не зарегистрирован."});

  if(msg.type==="reset"){
    room.state=makeState();
    room.clock=createClock(room.clock);
    scheduleClock(room);
    broadcast(room,{type:"reset",state:publicState(room),...clockState(room),opponentConnected:!!(room.white&&room.black)});
    return;
  }

  const receivedAt=Date.now();
  expireRoom(room,receivedAt);
  if(msg.type==="clock")return send(ws,{type:"clock",...clockState(room)});
  if(msg.type!=="move")return;

  if(!room.white||!room.black)return send(ws,{type:"error",message:"Ожидаем второго игрока."});
  if(room.state.turn!==playerColor)return send(ws,{type:"error",message:"Сейчас ход соперника."});
  if(roomStatus(room).over)return send(ws,{type:"error",message:"Партия уже завершена."});

  const from=msg.from,to=msg.to;
  if(!from||!to||![from.r,from.c,to.r,to.c].every(Number.isInteger))return send(ws,{type:"error",message:"Некорректный ход."});
  if(!inside(from.r,from.c)||!inside(to.r,to.c))return send(ws,{type:"error",message:"Клетка вне доски."});

  const moves=legal(room.state,from.r,from.c);
  const m=moves.find(x=>x.r===to.r&&x.c===to.c);
  if(!m)return send(ws,{type:"error",message:"Недопустимый ход."});

  const p=room.state.board[from.r][from.c];
  let promotion=null;
  if(p.type==="p"&&(to.r===0||to.r===8)){
    if(!validPromotion(msg.promotion))return send(ws,{type:"error",message:"Для превращения выберите Q, R, B или N."});
    promotion=msg.promotion;
  }

  const before=clone(room.state);
  const next=apply(room.state,from,m,promotion);
  const notation=san(before,from,m,promotion,next);
  next.history=room.state.history.concat([{san:notation,from:name(from.r,from.c),to:name(to.r,to.c)}]);
  next.positions=room.state.positions.concat([key(next)]);
  room.state=next;

  const st=roomStatus(room);
  afterMove(room.clock,playerColor,st.over,receivedAt);
  scheduleClock(room);
  broadcast(room,{
    type:"state",
    state:publicState(room),
    lastMove:{
      by:playerColor,
      capture:!!before.board[to.r][to.c]||!!m.enPassant,
      special:!!m.castle||!!m.commanderSwap||!!m.commanderJump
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
