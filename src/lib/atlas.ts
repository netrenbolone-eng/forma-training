import musclesData from '../anatomy/muscles.json';

export type AtlasMuscle = {
  muscle_id: string;
  name_ru: string;
  name_latin: string;
  group: string;
  view: 'front' | 'back';
  origin: string;
  insertion: string;
  function: string;
  atlas_object_ids: string[];
  glb: string;
};

export type AtlasManifest = {
  source: {
    title: string;
    author: string;
    source: string;
    license: string;
    licenseUrl: string;
    note: string;
  };
  additionalSources?: Array<{
    title: string;
    author: string;
    source: string;
    license: string;
    licenseUrl: string;
  }>;
  skeleton?: string;
  skeleton_object_ids?: string[];
  generatedAt: string;
  muscles: AtlasMuscle[];
};

export type MuscleColorRole = 'primary' | 'synergist' | 'antagonist' | 'neutral';

const MUSCLE_COLORS: Record<MuscleColorRole, number> = {
  primary: 0xc7f36a,
  synergist: 0xf0a36f,
  antagonist: 0x82918a,
  neutral: 0xc98e72,
};

export function getMuscleColor(role: MuscleColorRole): number {
  return MUSCLE_COLORS[role];
}

export function loadAtlasManifest(): AtlasManifest | null {
  if (typeof window === 'undefined') return null;
  try {
    const el = document.getElementById('atlas-manifest');
    if (!el) return null;
    return JSON.parse(el.textContent ?? '{}') as AtlasManifest;
  } catch {
    return null;
  }
}

export function findMuscleById(muscle_id: string): (typeof musclesData)[number] | undefined {
  return musclesData.find((muscle) => muscle.id === muscle_id);
}

export function getMuscleColorRole(
  muscle_id: string,
  primary: string[],
  synergists: string[],
  antagonists: string[]
): MuscleColorRole {
  if (primary.includes(muscle_id)) return 'primary';
  if (synergists.includes(muscle_id)) return 'synergist';
  if (antagonists.includes(muscle_id)) return 'antagonist';
  return 'neutral';
}
