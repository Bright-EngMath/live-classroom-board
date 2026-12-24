// All Supabase settings live in this one file.
// The publishable key is meant to be public: the database rules (RLS) protect the data.
export const CONFIG = {
  SUPABASE_URL: 'https://rmtmhpoabshkivwfxhuj.supabase.co',
  SUPABASE_KEY: 'sb_publishable_TuLsUYJME-pWaGbg29Bjtw_313hoctz',
  STORAGE_BUCKET: 'boards',
  APP_NAME: 'Bright EngMath Live Board',
  // Teaching room (camera and voice): free public servers that help two devices find each other. They never carry the picture or the sound.
  // On some school or mobile networks two devices cannot reach each other directly. A paid relay (TURN) solves that: add one line to the list, for example
  //   { urls: 'turn:turn.example.com:3478', username: 'name', credential: 'password' },
  ICE_SERVERS: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  ],
  BACKGROUNDS: false,       // pictures behind the person in the camera (switched off; the filter stays)
  TEACHER_NAME: 'Maya',   // shown to students: "Waiting for Teacher Maya to check your work"
};
