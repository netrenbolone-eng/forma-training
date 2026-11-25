import { t } from '../i18n'

type MuscleFigureProps = { compact?: boolean; back?: boolean }

export function MuscleFigure({ compact = false, back = false }: MuscleFigureProps) {
  return (
    <svg className={compact ? 'muscle-figure muscle-figure--compact' : 'muscle-figure'} viewBox="0 0 220 300" role="img" aria-label={t('exercise.anatomyAria')}>
      <circle cx="110" cy="27" r="17" fill="var(--steel-border-strong)" />
      <path d="M75 61 Q110 49 145 61 L158 116 149 145 146 265 74 265 71 145 62 116Z" fill="var(--steel-mid)" stroke="var(--steel-border-strong)" strokeWidth="1.5" />
      <path d="M74 65 48 170 63 175 91 83M146 65l26 105-15 5-28-92" fill="var(--steel-mid)" stroke="var(--steel-border-strong)" strokeWidth="1.5" />
      {back ? (
        <>
          <path d="M78 72 Q110 59 142 72 L137 111 Q110 128 83 111Z" fill="var(--muscle-primary)" />
          <path d="M82 122 Q68 140 78 178 L94 154 93 128Z M138 122 Q152 140 142 178 L126 154 127 128Z" fill="var(--muscle-secondary)" />
          <path d="M91 84 108 122 110 171 94 190 80 129Z M129 84 112 122 110 171 126 190 140 129Z" fill="var(--steel-border-strong)" stroke="var(--steel-border-strong)" />
        </>
      ) : (
        <>
          <path d="M75 78 Q91 65 108 81 Q104 111 82 108 Q67 101 75 78Z" fill="var(--muscle-primary)" />
          <path d="M145 78 Q129 65 112 81 Q116 111 138 108 Q153 101 145 78Z" fill="var(--muscle-primary)" />
          <path d="M73 70 Q61 66 58 79 Q60 91 73 90Z M147 70 Q159 66 162 79 Q160 91 147 90Z" fill="var(--muscle-secondary)" />
          <path d="M65 119 Q57 140 68 160 L79 141 76 118Z M155 119 Q163 140 152 160 L141 141 144 118Z" fill="var(--muscle-secondary)" />
          <path d="M93 119 Q110 126 127 119" stroke="var(--steel-border-strong)" strokeWidth="2" fill="none" />
        </>
      )}
      <path d="M110 112v150" stroke="var(--steel-border-strong)" strokeWidth="1" />
    </svg>
  )
}
