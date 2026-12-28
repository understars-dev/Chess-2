/* One rules engine for Node.js, Cloudflare and the browser. */
(function(root,factory){if(typeof module==="object"&&module.exports)module.exports=factory();else root.ChessEngine=factory();})(globalThis,function(){
"use strict";
const FILES = "abcdefghi";

const VARIANTS={custom:9,standard:8,"960":8};
function mode(s){return s.variant|| (s.board.length===9?"custom":"standard")}
function inside(s,r,c){const n=s.board.length;return r>=0&&r<n&&c>=0&&c<n;}
function opp(c){return c==="w"?"b":"w";}
function name(s,r,c){return FILES[c]+(s.board.length-r);}
function chess960Back(index){
  let n=index,a=Array(8).fill(null);
  a[(n%4)*2+1]="b";n=Math.floor(n/4);
  a[(n%4)*2]="b";n=Math.floor(n/4);
  let slots=a.map((v,i)=>v?null:i).filter(v=>v!==null);a[slots[n%6]]="q";n=Math.floor(n/6);
  const pairs=[[0,1],[0,2],[0,3],[0,4],[1,2],[1,3],[1,4],[2,3],[2,4],[3,4]],pair=pairs[n%10];
  slots=a.map((v,i)=>v?null:i).filter(v=>v!==null);a[slots[pair[0]]]="n";a[slots[pair[1]]]="n";
  slots=a.map((v,i)=>v?null:i).filter(v=>v!==null);a[slots[0]]="r";a[slots[1]]="k";a[slots[2]]="r";
  return a;
}
function backRank(variant,index){return variant==="custom"?["r","n","b","q","k","c","b","n","r"]:variant==="960"?chess960Back(index):["r","n","b","q","k","b","n","r"]}
function validSetup(variant,index){return Object.hasOwn(VARIANTS,variant)&&(variant!=="960"||(Number.isInteger(index)&&index>=0&&index<960));}
function initialBoard(variant,index){
  const n=VARIANTS[variant],b=Array.from({length:n},()=>Array(n).fill(null)),back=backRank(variant,index);
  for(let c=0;c<n;c++){
    b[0][c]={color:"b",type:back[c]};b[1][c]={color:"b",type:"p"};
    b[n-2][c]={color:"w",type:"p"};b[n-1][c]={color:"w",type:back[c]};
  }
  return b;
}
function castleSetup(s,side){
  const v=mode(s),back=backRank(v,s.chess960Index??518);
  // Preserve the existing Nine rule: its kingside partner is the Commander on h-file.
  return {king:back.indexOf("k"),partner:v==="custom"&&side==="K"?7:side==="K"?back.lastIndexOf("r"):back.indexOf("r"),type:v==="custom"&&side==="K"?"c":"r",kingTo:side==="K"?6:2,partnerTo:side==="K"?5:3};
}
function range(a,b){return Array.from({length:Math.abs(a-b)+1},(_,i)=>a+i*Math.sign(b-a));}
function castleMove(s,r,c,p,side){
  const row=p.color==="w"?s.board.length-1:0,def=castleSetup(s,side),enemy=opp(p.color);
  if(r!==row||c!==def.king||!s.castling[p.color+side]||inCheck(s,p.color))return null;
  const partner=s.board[row][def.partner];
  if(partner?.color!==p.color||partner.type!==def.type)return null;
  const path=new Set([...range(c,def.kingTo),...range(def.partner,def.partnerTo),...range(c,def.partner)]);
  for(const file of path)if(file!==c&&file!==def.partner&&s.board[row][file])return null;
  // Test king transit after vacating its start; final check uses the fully castled position.
  for(const file of range(c,def.kingTo).slice(1,-1)){
    const transit=clone(s);transit.board[row][c]=null;transit.board[row][file]={...p};
    if(attacked(transit,row,file,enemy))return null;
  }
  return {r:row,c:mode(s)==="960"?def.partner:def.kingTo,castle:side,kingTo:def.kingTo,partnerFrom:def.partner,partnerTo:def.partnerTo};
}
function clone(s){
  return {
    variant:mode(s),chess960Index:s.chess960Index??null,
    board:s.board.map(r=>r.map(p=>p?{...p}:null)),
    turn:s.turn,
    castling:{...s.castling},
    enPassant:s.enPassant?{...s.enPassant}:null,
    halfmove:s.halfmove,
    fullmove:s.fullmove
  };
}

function king(s,col){
  for(let r=0;r<s.board.length;r++)for(let c=0;c<s.board.length;c++)
    if(s.board[r][c]?.color===col&&s.board[r][c]?.type==="k") return {r,c};
  return null;
}

function attacked(s,r,c,by){
  const b=s.board, pr=by==="w"?r+1:r-1;

  for(const dc of[-1,1])
    if(inside(s,pr,c+dc)&&b[pr][c+dc]?.color===by&&b[pr][c+dc]?.type==="p") return true;

  for(const [dr,dc] of[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]){
    const R=r+dr,C=c+dc;
    if(inside(s,R,C)&&b[R][C]?.color===by&&b[R][C]?.type==="n") return true;
  }

  for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++)
    if((dr||dc)&&inside(s,r+dr,c+dc)&&b[r+dr][c+dc]?.color===by&&b[r+dr][c+dc]?.type==="k") return true;

  // Commander: attacks exactly two squares in any direction, jumping the middle.
  for(let dr=-2;dr<=2;dr++)for(let dc=-2;dc<=2;dc++){
    if(Math.max(Math.abs(dr),Math.abs(dc))!==2) continue;
    const R=r+dr,C=c+dc;
    if(inside(s,R,C)&&b[R][C]?.color===by&&b[R][C]?.type==="c") return true;
  }

  for(const [dirs,types] of[
    [[[-1,0],[1,0],[0,-1],[0,1]],["r","q"]],
    [[[-1,-1],[-1,1],[1,-1],[1,1]],["b","q"]]
  ]){
    for(const [dr,dc] of dirs){
      let R=r+dr,C=c+dc;
      while(inside(s,R,C)){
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
    if(!inside(s,R,C))return;
    const t=s.board[R][C];
    if(!t)m.push({r:R,c:C,...e});
    else if(t.color!==p.color&&t.type!=="k")m.push({r:R,c:C,...e,capture:true});
  };

  if(p.type==="p"){
    const d=p.color==="w"?-1:1,start=p.color==="w"?s.board.length-2:1;
    if(inside(s,r+d,c)&&!s.board[r+d][c]){
      m.push({r:r+d,c});
      if(r===start&&!s.board[r+2*d][c])m.push({r:r+2*d,c,doublePawn:true});
    }
    for(const dc of[-1,1]){
      const R=r+d,C=c+dc;
      if(!inside(s,R,C))continue;
      const t=s.board[R][C];
      if(t&&t.color!==p.color&&t.type!=="k")m.push({r:R,c:C,capture:true});
      if(!t&&s.enPassant?.r===R&&s.enPassant?.c===C&&s.board[r]?.[C]?.type==="p"&&s.board[r][C].color!==p.color)m.push({r:R,c:C,capture:true,enPassant:true});
    }
  }else if(p.type==="n"){
    for(const[dr,dc]of[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]])add(r+dr,c+dc);
  }else if(["b","r","q"].includes(p.type)){
    const dirs=[];
    if(["b","q"].includes(p.type))dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
    if(["r","q"].includes(p.type))dirs.push([-1,0],[1,0],[0,-1],[0,1]);
    for(const[dr,dc]of dirs){
      let R=r+dr,C=c+dc;
      while(inside(s,R,C)){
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
      if(!inside(s,R,C))continue;
      const t=s.board[R][C];
      if(t&&t.type!=="k")m.push({r:R,c:C,commanderSwap:true,capture:t.color!==p.color});
    }
  }else if(p.type==="k"){
    for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++)if(dr||dc)add(r+dr,c+dc);
    for(const side of ["K","Q"]){const castle=castleMove(s,r,c,p,side);if(castle)m.push(castle);}

  }
  return m;
}

function apply(s,from,m,promo=null){
  const n=clone(s),p=n.board[from.r][from.c],target=n.board[m.r][m.c];
  n.board[from.r][from.c]=null;n.enPassant=null;
  if(m.enPassant)n.board[from.r][m.c]=null;
  if(m.castle){
    const partner=n.board[from.r][m.partnerFrom];n.board[from.r][m.partnerFrom]=null;
    n.board[from.r][m.kingTo]={...p};n.board[from.r][m.partnerTo]={...partner};
  }else if(m.commanderSwap){
    n.board[m.r][m.c]={...p};n.board[from.r][from.c]={...target};
  }else{
    n.board[m.r][m.c]={...p};if(promo)n.board[m.r][m.c].type=promo;
  }
  if(m.doublePawn)n.enPassant={r:(from.r+m.r)/2,c:from.c};
  if(p.type==="k")n.castling[p.color+"K"]=n.castling[p.color+"Q"]=false;
  function revoke(piece,r,c){
    if(!piece)return;
    const row=piece.color==="w"?s.board.length-1:0;
    if(r!==row)return;
    for(const side of ["K","Q"]){const def=castleSetup(s,side);if(c===def.partner&&piece.type===def.type)n.castling[piece.color+side]=false;}
    // The historical Nine right was also lost if its i-file rook moved.
    if(mode(s)==="custom"&&c===8&&piece.type==="r")n.castling[piece.color+"K"]=false;
  }
  revoke(p,from.r,from.c);if(!m.castle)revoke(target,m.r,m.c);
  n.turn=opp(s.turn);if(s.turn==="b")n.fullmove++;
  n.halfmove=(p.type==="p"||(!m.castle&&target)||m.enPassant)?0:s.halfmove+1;
  return n;
}

function legal(s,r,c){
  const p=s.board[r]?.[c];
  if(!p||p.color!==s.turn)return[];
  return pseudo(s,r,c).filter(m=>!inCheck(apply(s,{r,c},m),p.color));
}

function all(s,col=s.turn){
  const view={...s,turn:col},out=[];
  for(let r=0;r<s.board.length;r++)for(let c=0;c<s.board.length;c++)
    if(s.board[r][c]?.color===col)
      for(const m of legal(view,r,c))out.push({from:{r,c},to:m});
  return out;
}

function materialDraw(s){
  const x=[];
  for(let r=0;r<s.board.length;r++)for(let c=0;c<s.board.length;c++){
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
  for(let r=0;r<s.board.length;r++)for(let c=0;c<s.board.length;c++){
    const p=s.board[r][c];
    b+=p?p.color+p.type:"--";
  }
  // En passant changes position identity only if a legal capture exists.
  const ep=s.enPassant,fromRow=ep?ep.r+(s.turn==="w"?1:-1):null;
  const effective=ep&&[-1,1].some(dc=>legal(s,fromRow,ep.c+dc).some(m=>m.enPassant&&m.r===ep.r&&m.c===ep.c));
  return b+"|"+s.turn+"|"+
    ["wK","wQ","bK","bQ"].filter(k=>s.castling[k]).join(",")+"|"+
    (effective?name(s,ep.r,ep.c):"-");
}

function status(s){
  const moves=all(s), ch=inCheck(s,s.turn);
  if(!moves.length)return {over:true,text:ch?`Мат — ${s.turn==="w"?"чёрные":"белые"} победили`:"Пат — ничья"};
  if(materialDraw(s))return {over:true,text:"Ничья — недостаточно материала"};
  const k=key(s);
  if((s.positions||[]).filter(x=>x===k).length>=3)return {over:true,text:"Ничья — троекратное повторение позиции"};
  if(s.halfmove>=100)return {over:true,text:"Ничья — правило 50 ходов"};
  return {over:false,text:ch?"Шах":`Ход ${s.turn==="w"?"белых":"чёрных"}`};
}

// Existing rooms used raw en-passant fields in repetition keys. Upgrade only recognizable legacy keys.
function upgradeState(state){
  if(state.variant)return state;
  const variant=mode(state),n=state.board.length;
  const positions=(state.positions||[]).map(old=>{
    const [cells,turn,rights,ep]=old.split("|");
    if(!ep||ep==="-"||cells.length!==2*n*n)return old;
    const board=Array.from({length:n},(_,r)=>Array.from({length:n},(_,c)=>{
      const p=cells.slice((r*n+c)*2,(r*n+c)*2+2);return p==="--"?null:{color:p[0],type:p[1]};
    }));
    const enPassant={r:n-Number(ep.slice(1)),c:FILES.indexOf(ep[0])};
    if(!inside({board},enPassant.r,enPassant.c))return old;
    return key({variant,board,turn,castling:Object.fromEntries(["wK","wQ","bK","bQ"].map(k=>[k,rights.split(",").includes(k)])),enPassant});
  });
  return {...state,variant,chess960Index:null,positions};
}
function makeState(variant="custom",chess960Index=variant==="960"?518:null){
  if(!validSetup(variant,chess960Index))throw new Error("Invalid chess variant or Chess960 index");
  const s={
    variant,chess960Index:variant==="960"?chess960Index:null,board:initialBoard(variant,chess960Index),turn:"w",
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
  else if(m.commanderSwap)out="C↔"+name(s,m.r,m.castle?m.kingTo:m.c);
  else if(p.type==="c")out="C"+name(s,m.r,m.castle?m.kingTo:m.c);
  else{
    const cap=!!target||m.enPassant;
    out+=p.type==="p"?(cap?FILES[from.c]:""):(p.type==="n"?"N":p.type.toUpperCase());
    if(cap)out+="x";
    out+=name(s,m.r,m.castle?m.kingTo:m.c);
    if(promo)out+="="+promo.toUpperCase();
  }
  if(inCheck(next,next.turn))out+=all(next,next.turn).length?"+":"#";
  return out;
}

function makeMove(s,from,to,promotion=null){
  if(!from||!to||![from.r,from.c,to.r,to.c].every(Number.isInteger)||!inside(s,from.r,from.c)||!inside(s,to.r,to.c)||status(s).over)return null;
  const p=s.board[from.r][from.c],m=p&&legal(s,from.r,from.c).find(x=>x.r===to.r&&x.c===to.c);
  if(!m)return null;
  const promotes=p.type==="p"&&(to.r===0||to.r===s.board.length-1);
  if(promotes?!["q","r","b","n"].includes(promotion):promotion!==null&&promotion!==undefined)return null;
  const next=apply(s,from,m,promotes?promotion:null);
  const notation=san(s,from,m,promotes?promotion:null,next);
  next.history=[...(s.history||[]),{san:notation,from:name(s,from.r,from.c),to:name(s,m.r,m.castle?m.kingTo:m.c)}];
  next.positions=[...(s.positions||[]),key(next)];
  return {state:next,capture:!m.castle&&(!!s.board[to.r][to.c]||!!m.enPassant),special:!!m.castle||!!m.commanderSwap||!!m.commanderJump};
}
return {makeState,makeMove,status,legal,king,check:inCheck,key,name,validSetup,chess960Back,mode,upgradeState};
});
