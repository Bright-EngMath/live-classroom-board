// This app has no camera backgrounds: nothing of them is loaded here. (The camera code asks for these names.)
export const BACKGROUNDS = [];
export const paintBackground = () => null, coverDraw = () => {};
export const segmenter = { open: () => Promise.reject(new Error('no backgrounds here')) };
