export type ParsedVoiceCommand =
  | { kind: 'set'; weight: number; reps: number; exerciseQuery?: string }
  | { kind: 'repeat' }
  | { kind: 'exercise'; exerciseQuery: string }
  | { kind: 'unknown'; original: string }

const NUMBER_WORDS: Record<string, number> = {
  ноль: 0, нуль: 0,
  один: 1, одна: 1, одно: 1, одну: 1, раз: 1,
  два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9,
  десять: 10, одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14,
  пятнадцать: 15, шестнадцать: 16, семнадцать: 17, восемнадцать: 18, девятнадцать: 19,
  двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60,
  семьдесят: 70, восемьдесят: 80, девяносто: 90, сто: 100,
}

function numberFromToken(token: string): number | null {
  if (/^\d+(?:[,.]\d+)?$/.test(token)) return Number(token.replace(',', '.'))
  return NUMBER_WORDS[token] ?? null
}

function parseNumbers(tokens: string[]): Array<{ value: number; index: number }> {
  const values: Array<{ value: number; index: number }> = []
  for (let i = 0; i < tokens.length; i += 1) {
    const value = numberFromToken(tokens[i])
    if (value !== null) {
      let combined = value
      const next = tokens[i + 1] ? numberFromToken(tokens[i + 1]) : null
      if (value >= 20 && value % 10 === 0 && next !== null && next > 0 && next < 10) {
        combined += next
        i += 1
      }
      values.push({ value: combined, index: i })
    }
  }
  return values
}

export function parseVoiceCommand(input: string, previous?: { weight: number; reps: number }): ParsedVoiceCommand {
  const original = input.trim()
  const normalized = original.toLocaleLowerCase('ru-RU').replace(/[ё]/g, 'е').replace(/[—–]/g, ' ').replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ')
  if (!normalized) return { kind: 'unknown', original }
  if (/еще один такой же|ещё один такой же|такои? же|повтори|еще раз|ещё раз/.test(normalized)) {
    if (previous) return { kind: 'set', weight: previous.weight, reps: previous.reps }
    return { kind: 'repeat' }
  }

  const tokens = normalized.split(' ')
  const numbers = parseNumbers(tokens)
  if (numbers.length >= 2) {
    const first = numbers[0]
    const second = numbers[1]
    const weight = first.value
    const reps = second.value
    const beforeFirst = tokens.slice(0, Math.max(0, first.index + 1))
    const exerciseWords = beforeFirst.filter((word) => ![
      'запиши', 'записать', 'вес', 'килограмм', 'килограмма', 'килограммов', 'кг', 'на', 'повторов', 'повтор', 'раз',
    ].includes(word) && numberFromToken(word) === null)
    const exerciseQuery = exerciseWords.join(' ').trim()
    if (weight >= 0 && weight <= 500 && reps >= 1 && reps <= 300) {
      return { kind: 'set', weight, reps, ...(exerciseQuery ? { exerciseQuery } : {}) }
    }
  }

  const cleanup = normalized.replace(/^(найди|покажи|упражнение|ищи)\s+/, '').trim()
  if (cleanup && !numbers.length) return { kind: 'exercise', exerciseQuery: cleanup }
  return { kind: 'unknown', original }
}

export function formatSpeechError(error: string): string {
  if (error === 'not-allowed' || error === 'service-not-allowed') return 'voice.permission'
  if (error === 'no-speech') return 'voice.noSpeech'
  if (error === 'network') return 'voice.network'
  return 'voice.unavailable'
}
