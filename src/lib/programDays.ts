export const MAX_PROGRAM_DAYS = 7;

export function getProgramDayLetter(dayIndex: number): string {
  if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex >= MAX_PROGRAM_DAYS) {
    throw new RangeError(`Program day index must be between 0 and ${MAX_PROGRAM_DAYS - 1}.`);
  }
  return String.fromCharCode(65 + dayIndex);
}

export function getNextProgramDayIndex(dayIndexes: number[]): number | null {
  for (let index = 0; index < MAX_PROGRAM_DAYS; index += 1) {
    if (!dayIndexes.includes(index)) return index;
  }
  return null;
}

export function getOptionalProgramDayIndexes(dayIndexes: number[]): number[] {
  return [1, 2, 3].filter((dayIndex) => !dayIndexes.includes(dayIndex));
}

export function getProgramDayTitle(dayIndex: number): string {
  return `День ${getProgramDayLetter(dayIndex)}`;
}
