/** Approved 6F channel-ident sync points, in seconds from the start of the five-second film. */
export const identSync = {
  lundenburg: 0,
  kids: 1.14,
  ribbon: 1.745,
  bonk: 2.447,
  holdFrom: 2.83,
  duration: 5,
} as const;
export const identVoiceStarts = [identSync.lundenburg, identSync.kids, identSync.ribbon] as const;
export const identFrame = (seconds: number, fps = 30) => Math.round(seconds * fps);
