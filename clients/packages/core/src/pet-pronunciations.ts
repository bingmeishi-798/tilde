export const petPronunciations = [
  { word: "命令行", pinyin: ["ming4", "ling4", "hang2"], homophones: "命令杭" },
  { word: "换行符", pinyin: ["huan4", "hang2", "fu2"], homophones: "换杭符" },
  {
    word: "重试请求",
    pinyin: ["chong2", "shi4", "qing3", "qiu2"],
    homophones: "崇试请求",
  },
  {
    word: "重启应用",
    pinyin: ["chong2", "qi3", "ying4", "yong4"],
    homophones: "崇启应用",
  },
];

/** A live draft may stop partway through a word that has a pronunciation override. */
export function cutsPetPronunciation(
  text: string,
  start: number,
  end: number
): boolean {
  return petPronunciations.some(({ word }) => {
    for (let i = 1; i < word.length && end - i >= start; i++) {
      const available = text.slice(end - i, end - i + word.length);
      if (word.startsWith(available)) return true;
    }
    return false;
  });
}

/** For engines that accept plain text without a pronunciation dictionary. */
export function petSpeechHomophones(text: string): string {
  for (const { word, homophones } of petPronunciations) {
    text = text.replaceAll(word, homophones);
  }
  return text;
}
