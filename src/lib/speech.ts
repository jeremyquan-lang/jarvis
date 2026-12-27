export function cleanForSpeech(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, ' Code block. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' a link ')
    .replace(/[*_#>~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function takeSpeechChunks(buffer: string, flush: boolean) {
  const chunks: string[] = [];
  let rest = buffer;
  for (;;) {
    const sentence = /[.!?…]+(?=\s)|\n+/.exec(rest);
    let end = sentence ? sentence.index + sentence[0].length : -1;
    if (end === -1) {
      if (flush) end = rest.length;
      else if (rest.length > 200) {
        const space = rest.lastIndexOf(' ', 200);
        if (space > 60) end = space;
      }
    }
    if (end <= 0) break;
    chunks.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return { chunks, rest };
}
