import { supabase } from './supabase'
import type { ExerciseRecord } from './agent'

const BUCKET = 'custom-exercise-media'
const SIGNED_URL_TTL_SECONDS = 24 * 60 * 60

type CustomExerciseRow = {
  id: string
  name_ru: string
  name_latin: string
  aliases: string[]
  primary_muscles: string[]
  synergists: string[]
  antagonists: string[]
  view: 'front' | 'back'
  category: string
  media_type: 'atlas' | 'image' | 'video'
  media_path: string | null
  video_url: string | null
}

export type NewCustomExercise = {
  nameRu: string
  nameLatin: string
  aliases: string[]
  primary: string[]
  synergists: string[]
  antagonists: string[]
  view: 'front' | 'back'
  category: string
  mediaType: 'atlas' | 'image' | 'video'
  imageFile?: File
  videoUrl?: string
}

export async function loadCustomExercises(): Promise<ExerciseRecord[]> {
  const client = supabase
  if (!client) return []
  const { data, error } = await client
    .from('exercises')
    .select('id,name_ru,name_latin,aliases,primary_muscles,synergists,antagonists,view,category,media_type,media_path,video_url')
    .not('owner_link_id', 'is', null)
    .order('name_ru', { ascending: true })
  if (error) throw error

  const rows = (data ?? []) as CustomExerciseRow[]
  return Promise.all(rows.map(async (row) => {
    let mediaUrl: string | null = null
    if (row.media_path) {
      const { data: signed, error: signedError } = await client.storage
        .from(BUCKET)
        .createSignedUrl(row.media_path, SIGNED_URL_TTL_SECONDS)
      if (signedError) throw signedError
      mediaUrl = signed.signedUrl
    }
    return mapCustomExercise(row, mediaUrl)
  }))
}

export async function createCustomExercise(input: NewCustomExercise): Promise<ExerciseRecord> {
  if (!supabase) throw new Error('customExercise.backendMissing')
  const [{ data: role, error: roleError }, { data: ownerLinkId, error: linkError }] = await Promise.all([
    supabase.rpc('app_current_role'),
    supabase.rpc('app_current_link_id'),
  ])
  if (roleError) throw roleError
  if (linkError) throw linkError
  if (role !== 'owner' && role !== 'user') throw new Error('customExercise.roleBlocked')
  if (typeof ownerLinkId !== 'string' || !ownerLinkId) throw new Error('customExercise.roleBlocked')

  const id = `custom-${crypto.randomUUID()}`
  let mediaPath: string | null = null
  if (input.mediaType === 'image') {
    if (!input.imageFile) throw new Error('customExercise.imageRequired')
    const extension = input.imageFile.type === 'image/jpeg' ? 'jpg' : input.imageFile.type.split('/')[1]
    mediaPath = `${ownerLinkId}/${crypto.randomUUID()}.${extension}`
    const { error: uploadError } = await supabase.storage.from(BUCKET).upload(mediaPath, input.imageFile, {
      contentType: input.imageFile.type,
      cacheControl: '3600',
      upsert: false,
    })
    if (uploadError) throw uploadError
  }

  const { data, error } = await supabase
    .from('exercises')
    .insert({
      id,
      name_ru: input.nameRu,
      name_latin: input.nameLatin,
      aliases: input.aliases,
      primary_muscles: input.primary,
      synergists: input.synergists,
      antagonists: input.antagonists,
      view: input.view,
      category: input.category,
      owner_link_id: ownerLinkId,
      media_type: input.mediaType,
      media_path: mediaPath,
      video_url: input.mediaType === 'video' ? input.videoUrl : null,
    })
    .select('id,name_ru,name_latin,aliases,primary_muscles,synergists,antagonists,view,category,media_type,media_path,video_url')
    .single()

  if (error) {
    const cleanupError = await cleanupUploadedFile(mediaPath)
    if (cleanupError) throw new Error(`${error.message}; failed to remove uploaded image: ${cleanupError}`)
    throw error
  }

  const row = data as CustomExerciseRow
  if (!mediaPath) return mapCustomExercise(row)

  const { data: signed, error: signedError } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(mediaPath, SIGNED_URL_TTL_SECONDS)
  if (!signedError) return mapCustomExercise(row, signed.signedUrl)

  const { error: deleteError } = await supabase.from('exercises').delete().eq('id', id)
  const cleanupError = await cleanupUploadedFile(mediaPath)
  if (deleteError || cleanupError) {
    throw new Error(`Exercise preview failed and cleanup was incomplete: ${[signedError.message, deleteError?.message, cleanupError].filter(Boolean).join('; ')}`)
  }
  throw signedError
}

function mapCustomExercise(row: CustomExerciseRow, mediaUrl: string | null = null): ExerciseRecord {
  return {
    id: row.id,
    name_ru: row.name_ru,
    name_latin: row.name_latin,
    aliases: row.aliases ?? [],
    primary: row.primary_muscles ?? [],
    synergists: row.synergists ?? [],
    antagonists: row.antagonists ?? [],
    view: row.view,
    category: row.category,
    media_type: row.media_type,
    media_url: mediaUrl,
    video_url: row.video_url,
  }
}

async function cleanupUploadedFile(path: string | null): Promise<string | null> {
  if (!path || !supabase) return null
  const { error } = await supabase.storage.from(BUCKET).remove([path])
  return error?.message ?? null
}
