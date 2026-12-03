import { useState } from 'react'
import { t } from '../i18n'
import { getNextProgramDayIndex, getOptionalProgramDayIndexes, getProgramDayLetter, MAX_PROGRAM_DAYS } from '../lib/programDays'

type DayTab = { dayIndex: number; title: string }

type ProgramDayTabsProps = {
  days: DayTab[]
  activeDayIndex: number
  onSelect: (dayIndex: number) => void
  onAdd: (dayIndex: number) => void
  onRemove: (dayIndex: number) => void
  canManage?: boolean
}

export function ProgramDayTabs({ days, activeDayIndex, onSelect, onAdd, onRemove, canManage = true }: ProgramDayTabsProps) {
  const [pendingDayIndex, setPendingDayIndex] = useState<number | null>(null)
  const dayIndexes = days.map((day) => day.dayIndex)
  const optionalDayIndexes = getOptionalProgramDayIndexes(dayIndexes)
  const fixedTabs = [0, 1, 2, 3].map((dayIndex) => ({
    dayIndex,
    day: days.find((item) => item.dayIndex === dayIndex),
  })).filter(({ day }) => canManage || day)
  const extraDays = days.filter((day) => day.dayIndex >= 4).sort((a, b) => a.dayIndex - b.dayIndex)
  const nextDayIndex = getNextProgramDayIndex(dayIndexes)
  const canAddExtraDay = fixedTabs.every(({ day }) => day) && days.length < MAX_PROGRAM_DAYS && nextDayIndex !== null

  const confirmAdd = () => {
    if (pendingDayIndex === null) return
    onAdd(pendingDayIndex)
    setPendingDayIndex(null)
  }

  return (
    <>
      <div className="day-tabs" role="group" aria-label={t('program.trainingDays')}>
        {[...fixedTabs, ...extraDays.map((day) => ({ dayIndex: day.dayIndex, day }))].map(({ dayIndex, day }) => (
          day ? (
            <div className="day-tab-wrap" key={dayIndex}>
              <button
                className={`day-tab ${activeDayIndex === dayIndex ? 'is-selected' : ''}`}
                onClick={() => onSelect(dayIndex)}
                aria-label={day.title}
                aria-pressed={activeDayIndex === dayIndex}
              >
                {getProgramDayLetter(dayIndex)}
              </button>
              {canManage && days.length > 1 && (
                <button className="day-tab-remove" onClick={() => onRemove(dayIndex)} aria-label={`${t('common.remove')} ${day.title}`}>
                  ×
                </button>
              )}
            </div>
          ) : canManage && (dayIndex === 0 || optionalDayIndexes.includes(dayIndex)) ? (
            <button
              className="day-tab day-tab--add"
              key={dayIndex}
              onClick={() => setPendingDayIndex(dayIndex)}
              aria-label={`${t('program.addWorkout')} ${getProgramDayLetter(dayIndex)}`}
            >
              {getProgramDayLetter(dayIndex)}
            </button>
          ) : null
        ))}
        {canManage && canAddExtraDay && nextDayIndex !== null && (
          <button className="button button--light day-add-button" onClick={() => setPendingDayIndex(nextDayIndex)}>
            + {t('program.addDay')} ({days.length}/{MAX_PROGRAM_DAYS})
          </button>
        )}
      </div>
      {pendingDayIndex !== null && (
        <div className="modal-overlay" onClick={() => setPendingDayIndex(null)}>
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="program-day-confirm-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="program-day-confirm-title">{t('program.confirmAddWorkout')}</h2>
            <p className="muted">{t('program.confirmAddWorkoutHint', { letter: getProgramDayLetter(pendingDayIndex) })}</p>
            <div className="modal-actions">
              <button className="button button--light" onClick={() => setPendingDayIndex(null)}>{t('common.cancel')}</button>
              <button className="button button--dark" onClick={confirmAdd}>{t('program.addWorkout')}</button>
            </div>
          </section>
        </div>
      )}
    </>
  )
}
