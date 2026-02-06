
export interface LyricLine {
  time: number;
  text: string;
}

export interface AudioTrack {
  id: string;
  file: File;
  url: string;
  name: string;
  lyrics?: string;
  parsedLyrics?: LyricLine[];
}

export enum PlayerStatus {
  IDLE = 'IDLE',
  PLAYING = 'PLAYING',
  PAUSED = 'PAUSED'
}
