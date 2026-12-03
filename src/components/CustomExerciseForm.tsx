import { useState, type FormEvent } from 'react'
import { t } from '../i18n'
import { createCustomExercise } from '../lib/customExercises'
import type { ExerciseRecord } from '../lib/agent'
import muscles from '../anatomy/muscles.json'

type Props = {
  onClose: () => void
  onCreated: (exercise: ExerciseRecord) => void
}

type MediaType = 'atlas' | 'image' | 'video'
type MuscleFieldProps = {
  label: string
  selected: string[]
  onChange: (ids: string[]) => void
}

export function CustomExerciseForm({ onClose, onCreated }: Props) {
  const [nameRu, setNameRu] = useState('')
  const [nameLatin, setNameLatin] = useState('')
  const [aliasesText, setAliasesText] = useState('')
  const [primary, setPrimary] = useState<string[]>([])
  const [synergists, setSynergists] = useState<string[]>([])
  const [antagonists, setAntagonists] = useState<string[]>([])
  const [view, setView] = useState<'front' | 'back'>('front')
  const [mediaType, setMediaType] = useState<MediaType>('atlas')
  const [imageFile, setImageFile] = useState<File | undefined>()
  const [videoUrl, setVideoUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [errorText, setErrorText] = useState('')

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorText('')
    if (!nameRu.trim() || !primary.length) {
      setErrorText(t('customExercise.requiredFields'))
      return
    }
    if (mediaType === 'image' && !imageFile) {
      setErrorText(t('customExercise.imageRequired'))
      return
    }
    if (imageFile && (!['image/jpeg', 'image/png', 'image/webp'].includes(imageFile.type) || imageFile.size > 8 * 1024 * 1024)) {
      setErrorText(t('customExercise.imageInvalid'))
      return
    }
    if (mediaType === 'video') {
      try {
        const url = new URL(videoUrl)
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error('invalid')
      } catch {
        setErrorText(t('customExercise.videoInvalid'))
        return
      }
    }

    setSaving(true)
    try {
      const exercise = await createCustomExercise({
        nameRu: nameRu.trim(),
        nameLatin: nameLatin.trim() || nameRu.trim(),
        aliases: aliasesText.split(',').map((alias) => alias.trim()).filter(Boolean),
        primary,
        synergists,
        antagonists,
        view,
        category: 'Силовые',
        mediaType,
        imageFile,
        videoUrl: mediaType === 'video' ? videoUrl.trim() : undefined,
      })
      onCreated(exercise)
      onClose()
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught)
      setErrorText(message.startsWith('customExercise.') ? t(message) : message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <section
        className="modal custom-exercise-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="custom-exercise-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="custom-exercise-title">{t('customExercise.title')}</h2>
        <p className="muted">{t('customExercise.subtitle')}</p>
        <form className="custom-exercise-form" onSubmit={(event) => void submit(event)}>
          <label>
            {t('customExercise.name')}
            <input required maxLength={120} value={nameRu} onChange={(event) => setNameRu(event.target.value)} />
          </label>
          <label>
            {t('customExercise.latinName')}
            <input maxLength={120} value={nameLatin} onChange={(event) => setNameLatin(event.target.value)} />
          </label>
          <label>
            {t('customExercise.aliases')}
            <input value={aliasesText} onChange={(event) => setAliasesText(event.target.value)} placeholder={t('customExercise.aliasesHint')} />
          </label>
          <MuscleField label={t('exercise.primary')} selected={primary} onChange={setPrimary} />
          <MuscleField label={t('exercise.synergists')} selected={synergists} onChange={setSynergists} />
          <MuscleField label={t('exercise.antagonists')} selected={antagonists} onChange={setAntagonists} />
          <label>
            {t('customExercise.atlasView')}
            <select value={view} onChange={(event) => setView(event.target.value as 'front' | 'back')}>
              <option value="front">{t('atlas.front')}</option>
              <option value="back">{t('atlas.back')}</option>
            </select>
          </label>
          <label>
            {t('customExercise.visual')}
            <select value={mediaType} onChange={(event) => setMediaType(event.target.value as MediaType)}>
              <option value="atlas">{t('customExercise.visualAtlas')}</option>
              <option value="image">{t('customExercise.visualImage')}</option>
              <option value="video">{t('customExercise.visualVideo')}</option>
            </select>
          </label>
          {mediaType === 'image' && (
            <label>
              {t('customExercise.uploadImage')}
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setImageFile(event.target.files?.[0])} />
              <span className="muted">{t('customExercise.imageLimit')}</span>
            </label>
          )}
          {mediaType === 'video' && (
            <label>
              {t('customExercise.videoUrl')}
              <input type="url" required value={videoUrl} onChange={(event) => setVideoUrl(event.target.value)} placeholder="https://..." />
            </label>
          )}
          {errorText && <p className="error-text" role="alert">{errorText}</p>}
          <div className="modal-actions">
            <button type="button" className="button button--light" onClick={onClose} disabled={saving}>{t('common.cancel')}</button>
            <button type="submit" className="button button--dark" disabled={saving}>{saving ? t('common.loading') : t('common.save')}</button>
          </div>
        </form>
      </section>
    </div>
  )
}

function MuscleField({ label, selected, onChange }: MuscleFieldProps) {
  return (
    <label>
      {label}
      <select
        className="custom-exercise-muscle-select"
        multiple
        size={5}
        value={selected}
        onChange={(event) => onChange(Array.from(event.currentTarget.selectedOptions, (option) => option.value))}
      >
        {muscles.map((muscle) => <option key={muscle.id} value={muscle.id}>{muscle.name_ru}</option>)}
      </select>
    </label>
  )
}
