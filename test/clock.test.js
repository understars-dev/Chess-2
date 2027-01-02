const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createClock,snapshot,expire,afterMove,deadline}=require('../src/clock.cjs');

test('clock starts after opening moves, counts only active player, and adds increment',()=>{
  const c=createClock({base:10,increment:2},0);
  afterMove(c,'w',false,5000);
  assert.equal(c.running,false);
  afterMove(c,'b',false,10000);
  assert.equal(c.running,true);
  assert.equal(c.b,12000);
  assert.equal(deadline(c,'w'),20000);
  assert.equal(snapshot(c,'w',13000).w,7000);
  assert.equal(c.w,10000); // snapshots cannot alter authoritative state
  afterMove(c,'w',false,14000);
  assert.equal(c.w,8000);
  assert.equal(c.b,12000);
  assert.equal(deadline(c,'b'),26000);
});
test('flag persists, no increment revives it, terminal board stops clock',()=>{
  const c=createClock({base:1,increment:0},0);
  afterMove(c,'w',false,0);afterMove(c,'b',false,0);
  assert.equal(expire(c,'w',999),false);
  assert.equal(expire(c,'w',1000),true);
  afterMove(c,'w',false,1001);
  assert.equal(c.flagged,'w');assert.equal(c.w,0);assert.equal(deadline(c,'w'),null);
  const reset=createClock(c,1002);assert.equal(reset.flagged,null);assert.equal(reset.w,1000);
  afterMove(reset,'w',false,1002);afterMove(reset,'b',true,1002);
  assert.equal(reset.running,false);
});
test('zero means no clock and invalid controls use defaults',()=>{
  const c=createClock({base:0,increment:5},0);
  afterMove(c,'w',false,0);afterMove(c,'b',false,0);
  assert.equal(expire(c,'w',100000),false);assert.equal(deadline(c,'w'),null);
  assert.equal(createClock({base:null}).base,600);
  assert.equal(createClock({base:Infinity,increment:999}).increment,60);
});

test('only White may change valid clocks before the first legal move, including untimed games',()=>{
  const {configureClock}=require('../src/clock.cjs');const initial={history:[]};
  assert.equal(configureClock(initial,'w',{base:0,increment:0},123).base,0);
  assert.equal(configureClock(initial,'w',{base:300,increment:5},123).w,300000);
  assert.equal(configureClock(initial,'b',{base:300,increment:5}),null);
  assert.equal(configureClock(initial,'w',{base:Infinity,increment:5}),null);
  assert.equal(configureClock({history:[{}]},'w',{base:0,increment:0}),null);
});
