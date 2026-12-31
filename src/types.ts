export type FontChoice = 'ador' | 'hind';
export type ThemeChoice = 'light' | 'teal';
export type AlignChoice = 'left' | 'center' | 'right';
export type StudioMode = 'card' | 'video';
export type KineticStyle = 'word' | 'line';
export type HighlightStyle = 'band' | 'color';

export interface CardDraft {
  text: string;
  font: FontChoice;
  fontSize: number; // Logical px on 2048x2048 canvas (48 - 140)
  lineHeight: number; // Multiplier (1.25 - 1.9)
  align: AlignChoice;
  theme: ThemeChoice;
  padding: number; // Logical px on 2048x2048 canvas (100 - 320)
  highlightStyle: HighlightStyle;
}

export interface VideoDraft {
  subtitleText: string;
  syncOffsetMs: number; // -5000 to +5000 ms
  font: FontChoice;
  fontSize: number; // Logical px on 1080x1920 canvas (42 - 92)
  theme: ThemeChoice;
  kineticStyle: KineticStyle;
  showMicGraphic: boolean;
}

export interface TextSpan {
  text: string;
  highlighted: boolean;
}

export interface SubtitleCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  spans: TextSpan[];
  words: TextSpan[];
}

export const DEFAULT_CARD_DRAFT: CardDraft = {
  text: 'কিছু কথা খুব ==নীরবে== মনে গেঁথে যায়, যা কখনো *ভুলে যাওয়া* যায় না।\n\nSilence often speaks louder than a thousand words.',
  font: 'ador',
  fontSize: 82,
  lineHeight: 1.52,
  align: 'center',
  theme: 'light',
  padding: 192,
  highlightStyle: 'band',
};

export const DEFAULT_VIDEO_DRAFT: VideoDraft = {
  subtitleText: `1
00:00:00,000 --> 00:00:02,800
কিছু মুহূর্ত ==চিরদিন== মনে থেকে যায়

2
00:00:02,800 --> 00:00:03,400
...

3
00:00:03,400 --> 00:00:06,200
ছোট ছোট *ভালোবাসায়* গড়ে ওঠে সুন্দর জীবন

4
00:00:06,200 --> 00:00:06,700
।

5
00:00:06,700 --> 00:00:09,600
Every quiet step carries ==meaning== forward`,
  syncOffsetMs: 0,
  font: 'ador',
  fontSize: 64,
  theme: 'teal',
  kineticStyle: 'word',
  showMicGraphic: true,
};
