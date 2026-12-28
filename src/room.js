import { makeState as newGame, makeMove, status, validSetup, mode, upgradeState } from "./engine.js";
import clocks from "./clock.cjs";
import seats from "./seats.cjs";
const {seatFor,reserve}=seats;
const { createClock, configureClock, snapshot, expire, afterMove, deadline } = clocks;

export class ChessRoom {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.sockets = new Map(); this.rooms = new Map(); this.queue = Promise.resolve(); }

  enqueue(fn) { const result=this.queue.then(fn); this.queue=result.catch(()=>{}); return result; }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    server.addEventListener("message", e => {
      this.enqueue(()=>this.message(server, String(e.data))).catch(error => {
        console.error("Room message failed", error?.stack || error);
        this.send(server,{type:"error",message:`Ошибка сервера комнаты: ${String(error?.message||error).slice(0,180)}`});
      });
    });
    server.addEventListener("close", () => this.enqueue(()=>this.disconnect(server)));
    server.addEventListener("error", () => this.enqueue(()=>this.disconnect(server)));
    return new Response(null, { status: 101, webSocket: client });
  }

  async persist() {
    const data={};
    for(const [id,room] of this.rooms)data[id]={id,state:room.state,clock:room.clock,seats:room.seats};
    await this.ctx.storage.put("rooms",data);
  }
  async read() {
    const saved=await this.ctx.storage.get("rooms")||{};
    for(const [id,room] of Object.entries(saved))if(!this.rooms.has(id)){
      room.state=upgradeState(room.state);
      const clock=room.clock||createClock();
      // Older records could contain a zero clock without a persisted result.
      if(clock.base>0&&clock.running&&!clock.flagged&&(clock.w===0||clock.b===0)){clock.flagged=clock.w===0?"w":"b";clock.running=false;}
      if(status(room.state).over)clock.running=false;
      this.rooms.set(id,{...room,clock,white:null,black:null});
    }
    return this.rooms;
  }
  send(ws, data) { try { ws.send(JSON.stringify(data)); } catch {} }
  broadcast(room, data) { for (const ws of [room.white?.ws, room.black?.ws]) if (ws) this.send(ws, data); }

  clockState(room) { return {clock:snapshot(room.clock,room.state.turn),gameOver:!!room.clock.flagged||status(room.state).over}; }
  async expireRoom(room,now=Date.now()) {
    if(!expire(room.clock,room.state.turn,now))return false;
    await this.persist();
    this.broadcast(room,{type:"state",state:room.state,...this.clockState(room)});
    return true;
  }
  async scheduleAlarm() {
    let next=Infinity;
    for(const room of this.rooms.values()){
      const due=deadline(room.clock,room.state.turn);
      if(due!==null)next=Math.min(next,due);
    }
    if(Number.isFinite(next))await this.ctx.storage.setAlarm(Math.max(Date.now()+1,Math.ceil(next)));
    else await this.ctx.storage.deleteAlarm();
  }
  async alarm() {
    return this.enqueue(async()=>{
      await this.read();
      for(const room of this.rooms.values())await this.expireRoom(room);
      await this.scheduleAlarm();
    });
  }

  async message(ws, raw) {
    let msg; try { msg = JSON.parse(raw); } catch { return this.send(ws, {type:"error",message:"Некорректное сообщение."}); }
    if(!msg||typeof msg!=="object")return;
    const receivedAt=Date.now();
    const rooms = await this.read();
    if (msg.type === "create") {
      if(this.sockets.has(ws))return this.send(ws,{type:"error",message:"Вы уже находитесь в комнате."});
      let id; do { id = crypto.randomUUID().slice(0,8).toUpperCase(); } while (rooms.has(id));
      const variant=msg.variant??"custom",index=msg.chess960Index??(variant==="960"?518:null);
      if(!validSetup(variant,index))return this.send(ws,{type:"error",message:"Некорректный режим игры."});
      const room = { id, state: newGame(variant,index), clock:createClock(msg.clock), white: null, black: null, seats:{w:null,b:null} };
      rooms.set(id,room); await this.attach(ws, room, "w"); return;
    }
    if (msg.type === "join") {
      if(this.sockets.has(ws))return this.send(ws,{type:"error",message:"Вы уже находитесь в комнате."});
      const id = String(msg.room || "").toUpperCase(), room = rooms.get(id);
      if (!room) return this.send(ws, {type:"error",message:"Комната не найдена."});
      const color=seatFor(room,msg.token);
      if(!color)return this.send(ws,{type:"error",message:"Место занято или недействительный ключ игрока."});
      await this.attach(ws, room, color); return;
    }
    const id = this.sockets.get(ws), room = rooms.get(id);
    if (!room) return this.send(ws, {type:"error",message:"Сначала создайте или подключитесь к комнате."});
    const color = room.white?.ws === ws ? "w" : room.black?.ws === ws ? "b" : null;
    if(!color)return this.send(ws,{type:"error",message:"Игрок не зарегистрирован."});
    if (msg.type === "reset") {
      room.state = newGame(mode(room.state),room.state.chess960Index??undefined); room.clock=createClock(room.clock);
      await this.persist(); await this.scheduleAlarm();
      this.broadcast(room,{type:"reset",state:room.state,...this.clockState(room),opponentConnected:!!(room.white&&room.black)}); return;
    }
    if(await this.expireRoom(room,receivedAt))await this.scheduleAlarm();
    if(msg.type==="clock")return this.send(ws,{type:"clock",...this.clockState(room)});
    if(msg.type==="clockControl"){
      const next=configureClock(room.state,color,msg.clock,receivedAt);
      if(!next)return this.send(ws,{type:"error",message:"Контроль времени может изменить только создатель комнаты до первого хода.",...this.clockState(room)});
      room.clock=next;await this.persist();await this.scheduleAlarm();
      this.broadcast(room,{type:"clock",...this.clockState(room)});return;
    }
    if(msg.type==="move"){
      if(!room.white||!room.black)return this.send(ws,{type:"error",message:"Ожидаем второго игрока."});
      if(room.state.turn!==color)return this.send(ws,{type:"error",message:"Сейчас ход соперника."});
      if(room.clock.flagged||status(room.state).over)return this.send(ws,{type:"error",message:"Партия уже завершена."});
      const result=makeMove(room.state,msg.from,msg.to,msg.promotion??null);
      if(!result)return this.send(ws,{type:"error",message:"Недопустимый ход."});
      room.state=result.state;
      afterMove(room.clock,color,status(room.state).over,receivedAt);
      await this.persist(); await this.scheduleAlarm();
      this.broadcast(room,{type:"state",state:room.state,...this.clockState(room),lastMove:{by:color,capture:result.capture,special:result.special}});return;
    }

  }

  async attach(ws, room, color) {
    await this.expireRoom(room);
    const token=reserve(room,color,()=>crypto.randomUUID());
    const seat=color==="w"?"white":"black",previous=room[seat]?.ws;
    room[seat]={ws};
    if(previous&&previous!==ws){this.sockets.delete(previous);try{previous.close(4001,"Reconnected")}catch{}}
    this.sockets.set(ws, room.id);
    try { await this.persist(); } catch (error) { this.send(ws,{type:"error",message:"Не удалось сохранить комнату."}); return; }
    await this.scheduleAlarm();
    this.send(ws,{type:"room",room:room.id,color,token,opponentConnected:!!(color === "w" ? room.black : room.white),state:room.state,...this.clockState(room)});
    this.broadcast(room,{type:"opponent",connected:!!(room.white&&room.black)});
  }

  async disconnect(ws) {
    this.sockets.delete(ws); const rooms=await this.read();
    for (const room of rooms.values()) {
      let changed=false;
      if(room.white?.ws===ws){room.white=null;changed=true;} if(room.black?.ws===ws){room.black=null;changed=true;}
      if(changed){this.broadcast(room,{type:"opponent",connected:!!(room.white&&room.black)});break;}
    }
  }
}

