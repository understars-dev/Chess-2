// A room code is an invitation, not proof of an existing player's identity.
function seatFor(room,token){
  const seats=room.seats||(room.seats={w:null,b:null});
  if(token!==undefined&&token!==null){
    if(typeof token!=="string"||!token)return null;
    return token===seats.w?"w":token===seats.b?"b":null;
  }
  return !seats.w&&!room.white?"w":!seats.b&&!room.black?"b":null;
}
function reserve(room,color,randomToken){
  const seats=room.seats||(room.seats={w:null,b:null});
  return seats[color]||(seats[color]=randomToken());
}
module.exports={seatFor,reserve};
