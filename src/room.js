const ROOM_INDEX = "room-index";
import { makeState as newGame, makeMove, status } from "./engine.js";

export class ChessRoom {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.sockets = new Map(); this.rooms = new Map(); }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    server.addEventListener("message", e => {
      this.message(server, String(e.data)).catch(error => {
        console.error("Room message failed", error?.stack || error);
        this.send(server,{type:"error",message:`Ошибка сервера комнаты: ${String(error?.message||error).slice(0,180)}`});
      });
    });
    server.addEventListener("close", () => this.disconnect(server));
    server.addEventListener("error", () => this.disconnect(server));
    return new Response(null, { status: 101, webSocket: client });
  }

  async persist() {
    const data={};
    for(const [id,room] of this.rooms)data[id]={id,state:room.state,clock:room.clock};
    await this.ctx.storage.put("rooms",data);
  }
  async read() {
    const saved=await this.ctx.storage.get("rooms")||{};
    for(const [id,room] of Object.entries(saved))if(!this.rooms.has(id))this.rooms.set(id,{...room,white:null,black:null});
    return this.rooms;
  }
  send(ws, data) { try { ws.send(JSON.stringify(data)); } catch {} }
  broadcast(room, data) { for (const ws of [room.white?.ws, room.black?.ws]) if (ws) this.send(ws, data); }

  async message(ws, raw) {
    let msg; try { msg = JSON.parse(raw); } catch { return this.send(ws, {type:"error",message:"Некорректное сообщение."}); }
    const rooms = await this.read();
    if (msg.type === "create") {
      let id; do { id = crypto.randomUUID().slice(0,8).toUpperCase(); } while (rooms.has(id));
      const base=Math.max(0,Math.min(86400,Number(msg.clock?.base)||600)), increment=Math.max(0,Math.min(3600,Number(msg.clock?.increment)||0));
      const room = { id, state: newGame(), clock:{base,increment,w:base*1000,b:base*1000,stamp:Date.now(),first:{w:false,b:false},running:false}, white: null, black: null };
      rooms.set(id,room); await this.attach(ws, room, "w"); return;
    }
    if (msg.type === "join") {
      const id = String(msg.room || "").toUpperCase(), room = rooms.get(id);
      if (!room) return this.send(ws, {type:"error",message:"Комната не найдена."});
      if (room.white && room.black) return this.send(ws, {type:"error",message:"Комната уже заполнена."});
      await this.attach(ws, room, room.white ? "b" : "w"); return;
    }
    const id = this.sockets.get(ws), room = rooms.get(id);
    if (!room) return this.send(ws, {type:"error",message:"Сначала создайте или подключитесь к комнате."});
    const color = room.white?.ws === ws ? "w" : room.black?.ws === ws ? "b" : null;
    if (msg.type === "reset") { room.state = newGame(); await this.persist(); this.broadcast(room,{type:"reset",state:room.state,opponentConnected:!!(room.white&&room.black)}); return; }
    if(msg.type==="move"){
      if(!room.white||!room.black)return this.send(ws,{type:"error",message:"Ожидаем второго игрока."});
      if(room.state.turn!==color)return this.send(ws,{type:"error",message:"Сейчас ход соперника."});
      if(status(room.state).over)return this.send(ws,{type:"error",message:"Партия уже завершена."});
      const result=makeMove(room.state,msg.from,msg.to,msg.promotion||null);
      if(!result)return this.send(ws,{type:"error",message:"Недопустимый ход."});
      const now=Date.now(),remaining=room.clock.running?Math.max(0,room.clock[color]-(now-room.clock.stamp)):room.clock[color];
      if(remaining<=0){room.clock[color]=0;room.clock.stamp=now;await this.persist();this.broadcast(room,{type:"state",state:room.state,clock:room.clock,gameOver:true,flagged:color});return;}
      room.clock.first ||= {w:false,b:false};room.clock.first[color]=true;
      room.clock.running=room.clock.first.w&&room.clock.first.b;
      room.clock[color]=remaining+(room.clock.running?room.clock.increment*1000:0);room.clock.stamp=now;
      room.state=result.state;await this.persist();
      this.broadcast(room,{type:"state",state:room.state,clock:room.clock,lastMove:{by:color,capture:result.capture,special:result.special},gameOver:status(room.state).over});return;
    }
    if (!color) this.send(ws,{type:"error",message:"Игрок не зарегистрирован."});
  }

  async attach(ws, room, color) {
    const player = {ws}; room[color === "w" ? "white" : "black"] = player;
    this.sockets.set(ws, room.id);
    try { await this.persist(); } catch (error) { this.send(ws,{type:"error",message:"Не удалось сохранить комнату."}); return; }
    room.clock ||= {base:600,increment:0,w:600000,b:600000,stamp:Date.now(),first:{w:false,b:false},running:false};
    room.clock.stamp=Date.now();
    this.send(ws,{type:"room",room:room.id,color,opponentConnected:!!(color === "w" ? room.black : room.white),state:room.state,clock:room.clock});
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

