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
    await send(w,{type:'create',clock:{base:10,increment:2}});const id=w.last('room').room;
    await send(b,{type:'join',room:id});assert.equal(b.last('room').clock.base,10);
    await send(w,move(7,0,6));assert.equal(w.last('state').clock.running,false);time+=3000;
    await send(b,move(1,0,2));assert.equal(alarmTime,23000);assert.deepEqual(w.last('state').clock,b.last('state').clock);assert.equal(w.last('state').clock.b,12000);
    time+=3000;await obj.disconnect(w);const w2=socket();await send(w2,{type:'join',room:id});assert.equal(w2.last('room').clock.w,7000);assert.equal(alarmTime,23000);
    time=23000;await obj.alarm();assert.equal(w2.last('state').gameOver,true);assert.equal(b.last('state').clock.flagged,'w');assert.equal(alarmTime,null);
    const restored=new ChessRoom({storage},{}),r=socket();await restored.message(r,JSON.stringify({type:'join',room:id}));assert.equal(r.last('room').clock.flagged,'w');assert.equal(r.last('room').gameOver,true);
    await send(w2,{type:'reset'});assert.equal(w2.last('reset').clock.w,10000);assert.equal(b.last('reset').clock.flagged,null);assert.equal(alarmTime,null);
    const n=socket(),n2=socket();await send(n,{type:'create',clock:{base:0}});await send(n2,{type:'join',room:n.last('room').room});await send(n,move(7,0,6));await send(n2,move(1,0,2));assert.equal(n.last('state').clock.base,0);assert.equal(n.last('state').gameOver,false);
  }finally{Date.now=actualNow;}
});
