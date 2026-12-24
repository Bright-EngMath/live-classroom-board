// Settings of the classroom app. The key is the public one; this app only uses it to pass messages between the devices of a class. It reads and writes no data.
export const CONFIG = {
  SUPABASE_URL: 'https://rmtmhpoabshkivwfxhuj.supabase.co',
  SUPABASE_KEY: 'sb_publishable_TuLsUYJME-pWaGbg29Bjtw_313hoctz',
  APP_NAME: 'Bright EngMath Classroom',
  // Free public servers that help two devices find each other. On some school or mobile networks a paid relay (TURN) is needed: add a line such as
  //   { urls: 'turn:turn.example.com:3478', username: 'name', credential: 'password' },
  ICE_SERVERS: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  ],
  BACKGROUNDS: false,
  TEACHER_NAME: '',
  // The library's public key (raw P-256, base64). While it is empty the class is joined with the invite link only.
  // With the key: every subscriber has one fixed room code, students join with the code, and only somebody with a certificate from the library can open a class.
  LIB_KEY: '',
  get CODE_JOIN() { return !!this.LIB_KEY; },
};
