const {test}=require('node:test');
const assert=require('node:assert/strict');
const move=(r,c,to)=>({type:'move',from:{r,c},to:{r:to,c}});
function socket(){return {messages:[],send(x){this.messages.push(JSON.parse(x));},last(type){return this.messages.filter(x=>x.type===type).at(-1);}};}
test('Durable Object schedules durable flag, reconnects without granting time, resets and accepts no-clock moves',async()=>{
  const {ChessRoom}=await import('../src/room.js');
  let persisted,alarmTime=null;const storage={async get(){return structuredClone(persisted);},async put(k,v){persisted=structuredClone(v);},async setAlarm(n){alarmTime=n;},async deleteAlarm(){alarmTime=null;}};
  const obj=new ChessRoom({storage},{}),w=socket(),b=socket();const send=(s,o)=>obj.message(s,JSON.stringify(o));
  const actualNow=Date.now;let time=10000;Date.now=()=>time;
  try{
    await send(w,{type:'create',clock:{base:10,increment:2}});const id=w.last('room').room,token=w.last('room').token;
    await send(b,{type:'join',room:id});assert.equal(b.last('room').clock.base,10);
    await send(w,move(7,0,6));assert.equal(w.last('state').clock.running,false);time+=3000;
    await send(b,move(1,0,2));assert.equal(alarmTime,23000);assert.deepEqual(w.last('state').clock,b.last('state').clock);assert.equal(w.last('state').clock.b,12000);
    time+=3000;await obj.disconnect(w);const w2=socket();const stranger=socket();await send(stranger,{type:'join',room:id});assert.equal(stranger.last('error').type,'error');await send(w2,{type:'join',room:id,token});assert.equal(w2.last('room').color,'w');assert.equal(w2.last('room').clock.w,7000);assert.equal(alarmTime,23000);
    time=23000;await obj.alarm();assert.equal(w2.last('state').gameOver,true);assert.equal(b.last('state').clock.flagged,'w');assert.equal(alarmTime,null);
    const restored=new ChessRoom({storage},{}),r=socket();await restored.message(r,JSON.stringify({type:'join',room:id,token}));assert.equal(r.last('room').clock.flagged,'w');assert.equal(r.last('room').gameOver,true);
    await send(w2,{type:'reset'});assert.equal(w2.last('reset').clock.w,10000);assert.equal(b.last('reset').clock.flagged,null);assert.equal(alarmTime,null);
    const n=socket(),n2=socket();await send(n,{type:'create',clock:{base:0}});await send(n2,{type:'join',room:n.last('room').room});await send(n,move(7,0,6));await send(n2,move(1,0,2));assert.equal(n.last('state').clock.base,0);assert.equal(n.last('state').gameOver,false);
  }finally{Date.now=actualNow;}
});

test('Cloudflare uses the same standard rules and rejects illegal promotion and unrecognized setup',async()=>{
  const {ChessRoom}=await import('../src/room.js');let saved;const storage={async get(){return structuredClone(saved);},async put(k,v){saved=structuredClone(v);},async setAlarm(){},async deleteAlarm(){}};const obj=new ChessRoom({storage},{}),w=socket(),b=socket();const send=(s,o)=>obj.message(s,JSON.stringify(o));
  await send(w,{type:'create',variant:'960',chess960Index:960});assert.equal(w.last('error').type,'error');
  await send(w,{type:'create',variant:'standard',clock:{base:0}});const room=w.last('room');assert.equal(room.state.board.length,8);
  await send(b,{type:'join',room:room.room});assert.deepEqual(b.last('room').state,room.state);
  await send(w,{...move(6,0,5),promotion:'k'});assert.equal(w.last('error').type,'error');assert.equal(w.last('state'),undefined);
  for(let i=0;i<2;i++)for(const [s,fr,fc,tr,tc] of [[w,7,1,5,2],[b,0,1,2,2],[w,5,2,7,1],[b,2,2,0,1]])await send(s,{type:'move',from:{r:fr,c:fc},to:{r:tr,c:tc}});
  assert.equal(w.last('state').gameOver,true);assert.equal(b.last('state').gameOver,true);
  await send(w,move(6,0,5));assert.match(w.last('error').message,/завершена/);
});

test('Durable Object persists pregame time control and rejects edits after first move',async()=>{
  const {ChessRoom}=await import('../src/room.js');let saved;const storage={async get(){return structuredClone(saved);},async put(k,v){saved=structuredClone(v);},async setAlarm(){},async deleteAlarm(){}};const obj=new ChessRoom({storage},{}),w=socket(),b=socket();const send=(s,o)=>obj.message(s,JSON.stringify(o));
  await send(w,{type:'create',clock:{base:0,increment:0}});const id=w.last('room').room;await send(b,{type:'join',room:id});
  await send(b,{type:'clockControl',clock:{base:300,increment:3}});assert.equal(b.last('error').clock.base,0);
  await send(w,{type:'clockControl',clock:{base:120,increment:2}});assert.equal(b.last('clock').clock.base,120);assert.equal(saved[id].clock.increment,2);
  await send(w,move(7,0,6));await send(w,{type:'clockControl',clock:{base:0,increment:0}});assert.equal(w.last('error').clock.base,120);assert.equal(saved[id].clock.base,120);
  await send(w,{type:'reset'});await send(w,{type:'clockControl',clock:{base:0,increment:0}});assert.equal(saved[id].clock.base,0);await send(w,move(7,0,6));await send(w,{type:'clockControl',clock:{base:60,increment:0}});assert.equal(w.last('error').clock.base,0);
});
