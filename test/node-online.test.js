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

test('Node room supports Chess960 setup, rejects invalid promotion, preserves player seat after disconnect',async t=>{
  const p=await port(),proc=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(p)}});t.after(()=>proc.kill());await once(proc.stdout,'data');const url='ws://127.0.0.1:'+p+'/ws',w=await client(url),b=await client(url);t.after(()=>{w.ws.terminate();b.ws.terminate()});
  w.send({type:'create',variant:'960',chess960Index:959,clock:{base:0}});const room=await w.next(type('room'));assert.equal(room.state.board.length,8);assert.equal(room.state.chess960Index,959);assert.ok(room.token);
  b.send({type:'join',room:room.room});const joined=await b.next(type('room'));assert.deepEqual(joined.state,room.state);assert.notEqual(joined.token,room.token);
  w.send({...move(6,0,5),promotion:'q'});await w.next(type('error'));w.send(move(6,0,5));await w.next(state(1));await b.next(state(1));
  w.ws.close();await b.next(x=>x.type==='opponent'&&!x.connected);
  const stranger=await client(url),returned=await client(url);t.after(()=>{stranger.ws.terminate();returned.ws.terminate()});stranger.send({type:'join',room:room.room});await stranger.next(type('error'));
  returned.send({type:'join',room:room.room,token:room.token});const back=await returned.next(type('room'));assert.equal(back.color,'w');assert.equal(back.state.history.length,1);
  b.send(move(1,0,2));await returned.next(state(2));returned.send({type:'reset'});const reset=await returned.next(type('reset'));assert.equal(reset.state.variant,'960');assert.equal(reset.state.chess960Index,959);assert.deepEqual(reset.state.board,room.state.board);
});

test('Node permits pregame creator settings, locks after the first move and unlocks on reset',async t=>{
  const p=await port(),proc=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(p)}});t.after(()=>proc.kill());await once(proc.stdout,'data');const url='ws://127.0.0.1:'+p+'/ws',w=await client(url),b=await client(url);t.after(()=>{w.ws.terminate();b.ws.terminate()});
  w.send({type:'create',clock:{base:0,increment:0}});const room=await w.next(type('room'));b.send({type:'join',room:room.room});await b.next(type('room'));
  b.send({type:'clockControl',clock:{base:60,increment:0}});const bad=await b.next(type('error'));assert.equal(bad.clock.base,0);
  w.send({type:'clockControl',clock:{base:300,increment:5}});assert.equal((await w.next(type('clock'))).clock.w,300000);assert.equal((await b.next(type('clock'))).clock.increment,5);
  w.send(move(7,0,6));let initial=await w.next(state(1));assert.equal(initial.clock.running,false);await b.next(state(1));
  w.send({type:'clockControl',clock:{base:0,increment:0}});assert.equal((await w.next(type('error'))).clock.base,300);
  b.send(move(1,0,2));await w.next(state(2));await b.next(state(2));
  w.send({type:'clockControl',clock:{base:60,increment:1}});assert.equal((await w.next(type('error'))).clock.base,300);
  w.send({type:'reset'});await w.next(type('reset'));await b.next(type('reset'));w.send({type:'clockControl',clock:{base:0,increment:0}});assert.equal((await w.next(type('clock'))).clock.base,0);await b.next(type('clock'));
  w.send(move(7,0,6));await w.next(state(1));w.send({type:'clockControl',clock:{base:60,increment:0}});assert.equal((await w.next(type('error'))).clock.base,0);
});
