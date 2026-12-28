const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {WebSocket}=require('ws');
const net=require('node:net');
async function port(){const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function client(url){
  const ws=new WebSocket(url),messages=[];ws.on('message',x=>messages.push(JSON.parse(x)));await once(ws,'open');
  return {ws,send:x=>ws.send(JSON.stringify(x)),async next(match){for(let i=0;i<500;i++){const j=messages.findIndex(match);if(j>=0)return messages.splice(j,1)[0];await new Promise(r=>setTimeout(r,10));}throw Error('message missing: '+JSON.stringify(messages));}};
}
const move=(r,c,to)=>({type:'move',from:{r,c},to:{r:to,c}});
const type=t=>x=>x.type===t;
const state=n=>x=>x.type==='state'&&x.state.history.length===n&&!!x.lastMove;
test('Node server synchronizes clients, flags without another move, rejects late move and resets',async t=>{
  const p=await port(),proc=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(p)}});t.after(()=>proc.kill());
  await once(proc.stdout,'data');const url='ws://127.0.0.1:'+p+'/ws';const w=await client(url),b=await client(url);t.after(()=>{w.ws.terminate();b.ws.terminate()});
  w.send({type:'create',clock:{base:.5,increment:.1}});const room=await w.next(type('room'));
  b.send({type:'join',room:room.room,clock:{base:123}});const joined=await b.next(type('room'));assert.equal(joined.clock.base,.5);assert.equal(joined.clock.w,500);
  w.send(move(7,0,6));let a=await w.next(state(1));assert.equal(a.clock.running,false);await b.next(state(1));
  b.send(move(1,0,2));a=await w.next(state(2));const other=await b.next(state(2));assert.deepEqual(a.clock,other.clock);assert.equal(a.clock.running,true);assert.equal(a.clock.b,600);
  const flag=await w.next(x=>x.type==='state'&&x.clock.flagged);const flagOther=await b.next(x=>x.type==='state'&&x.clock.flagged);assert.equal(flag.clock.flagged,'w');assert.equal(flag.clock.w,0);assert.equal(flag.gameOver,true);assert.deepEqual(flag.clock,flagOther.clock);
  w.send(move(7,1,6));assert.match((await w.next(type('error'))).message,/завершена/);
  w.send({type:'reset'});const reset=await w.next(type('reset'));assert.equal(reset.clock.w,500);assert.equal(reset.clock.running,false);assert.equal(reset.clock.flagged,null);assert.equal(reset.state.history.length,0);await b.next(type('reset'));
});
test('Node no-clock room accepts opening moves and has no flag',async t=>{
  const p=await port(),proc=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(p)}});t.after(()=>proc.kill());await once(proc.stdout,'data');
  const url='ws://127.0.0.1:'+p+'/ws',w=await client(url),b=await client(url);t.after(()=>{w.ws.terminate();b.ws.terminate()});
  w.send({type:'create',clock:{base:0,increment:0}});const room=await w.next(type('room'));b.send({type:'join',room:room.room});await b.next(type('room'));
  w.send(move(7,0,6));await w.next(state(1));b.send(move(1,0,2));const s=await w.next(state(2));assert.equal(s.clock.base,0);assert.equal(s.clock.running,false);assert.equal(s.gameOver,false);
});
