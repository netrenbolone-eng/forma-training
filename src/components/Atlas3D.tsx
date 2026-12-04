import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { MouseEvent, PointerEvent } from 'react';
import { findMuscleById, getMuscleColor, getMuscleColorRole } from '../lib/atlas';
import { t } from '../i18n';
import type { ExerciseRecord } from '../lib/agent';
import atlasManifest from '../anatomy/atlas/manifest.json';
import defaultExerciseCatalog from '../data/exercises.json';

type AtlasView = 'front' | 'back';

const atlasAssetUrls = import.meta.glob('../anatomy/atlas/*.glb', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;
const availableMuscles = atlasManifest.muscles.filter((muscle) => atlasAssetUrls[`../anatomy/${muscle.glb}`]);
const skeletonAssetUrl = atlasManifest.skeleton ? atlasAssetUrls[`../anatomy/${atlasManifest.skeleton}`] : undefined;
const firstMuscleForView = (view: AtlasView) => availableMuscles.find((muscle) => muscle.view === view)?.muscle_id ?? null;
const modelCache = new Map<string, Promise<THREE.Group>>();

function clearModelRoot(root: THREE.Group) {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => { if (material.userData.atlasOwned) material.dispose(); });
  });
  root.clear();
}

function disposeScene(scene: THREE.Object3D) {
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => { if (material.userData.atlasOwned) material.dispose(); });
  });
}

function loadCachedScene(url: string): Promise<THREE.Group> {
  const cached = modelCache.get(url);
  if (cached) return cached;
  const promise = new GLTFLoader().loadAsync(url).then((gltf) => gltf.scene).catch((error: unknown) => {
    modelCache.delete(url);
    throw error;
  });
  modelCache.set(url, promise);
  return promise;
}

interface Atlas3DProps {
  selectedExercise?: ExerciseRecord | null;
  selectedMuscleId?: string | null;
  onMuscleSelect?: (muscleId: string | null) => void;
  exerciseCatalog?: ExerciseRecord[];
}

export function Atlas3D({
  selectedExercise,
  selectedMuscleId: externalSelectedMuscleId,
  onMuscleSelect,
  exerciseCatalog = defaultExerciseCatalog,
}: Atlas3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelRootRef = useRef<THREE.Group | null>(null);
  const renderRef = useRef<() => void>(() => {});
  const raycasterRef = useRef(new THREE.Raycaster());
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const ignoreClickRef = useRef(false);
  const cameraDistanceRef = useRef(2.8);
  const initialMuscle = availableMuscles.find((muscle) => muscle.muscle_id === externalSelectedMuscleId);
  const initialView: AtlasView = initialMuscle?.view === 'back'
    ? 'back'
    : selectedExercise?.view === 'back' ? 'back' : 'front';
  const [webglError, setWebglError] = useState(false);
  const [modelError, setModelError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<AtlasView>(initialView);
  const [panMode, setPanMode] = useState(false);
  const [showMuscleDetails, setShowMuscleDetails] = useState(false);
  const viewRef = useRef<AtlasView>(initialView);
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(
    () => externalSelectedMuscleId ?? firstMuscleForView(initialView),
  );

  const primaryIds = useMemo(() => selectedExercise?.primary ?? [], [selectedExercise]);
  const synergistIds = useMemo(() => selectedExercise?.synergists ?? [], [selectedExercise]);
  const antagonistIds = useMemo(() => selectedExercise?.antagonists ?? [], [selectedExercise]);
  const musclesToLoad = useMemo(() => {
    if (!selectedExercise) return availableMuscles;
    const activeIds = new Set([...primaryIds, ...synergistIds, ...antagonistIds]);
    return availableMuscles.filter((muscle) => activeIds.has(muscle.muscle_id));
  }, [selectedExercise, primaryIds, synergistIds, antagonistIds]);
  const unavailableMuscleNames = useMemo(() => {
    if (!selectedExercise) return [];
    const availableIds = new Set(availableMuscles.map((muscle) => muscle.muscle_id));
    const activeIds = new Set([...primaryIds, ...synergistIds, ...antagonistIds]);
    return [...activeIds]
      .filter((muscleId) => !availableIds.has(muscleId))
      .map((muscleId) => findMuscleById(muscleId)?.name_ru)
      .filter((name): name is string => Boolean(name));
  }, [selectedExercise, primaryIds, synergistIds, antagonistIds]);
  const muscleExercises = useMemo(() => {
    if (!selectedMuscle) return [];
    const primaryExercises = exerciseCatalog.filter((exercise) => exercise.primary.includes(selectedMuscle));
    const matches = primaryExercises.length
      ? primaryExercises
      : exerciseCatalog.filter((exercise) => exercise.synergists.includes(selectedMuscle));
    return matches.slice(0, 6);
  }, [exerciseCatalog, selectedMuscle]);

  const updateMuscleColors = useCallback(() => {
    const root = modelRootRef.current;
    if (!root) return;

    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || typeof object.userData.muscle_id !== 'string') return;
      const muscleId = object.userData.muscle_id as string;
      const role = getMuscleColorRole(muscleId, primaryIds, synergistIds, antagonistIds);
      const colorRole = selectedExercise ? role : selectedMuscle === muscleId ? 'primary' : 'neutral';
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.forEach((material) => {
        if (material instanceof THREE.MeshStandardMaterial) material.color.setHex(getMuscleColor(colorRole));
      });
    });
    renderRef.current();
  }, [primaryIds, synergistIds, antagonistIds, selectedExercise, selectedMuscle]);

  const positionCamera = useCallback((nextView: AtlasView, distance = cameraDistanceRef.current) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    camera.position.set(0, 0, nextView === 'front' ? distance : -distance);
    camera.up.set(0, 1, 0);
    controls.target.set(0, 0, 0);
    controls.minDistance = Math.max(0.35, distance * 0.28);
    controls.maxDistance = Math.max(4, distance * 3);
    controls.update();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    try {
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
      renderer.setSize(container.clientWidth, container.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setClearColor(0x111311, 1);
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x111311);
      const camera = new THREE.PerspectiveCamera(36, container.clientWidth / container.clientHeight, 0.01, 30);
      camera.position.set(0, 0, cameraDistanceRef.current);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.07;
      controls.rotateSpeed = 0.65;
      controls.zoomSpeed = 0.8;
      controls.enablePan = true;
      controls.minDistance = 0.35;
      controls.maxDistance = 8;

      scene.add(new THREE.HemisphereLight(0xfffaf4, 0x7d7772, 2.1));
      const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
      keyLight.position.set(-3, 5, 6);
      scene.add(keyLight);
      const fillLight = new THREE.DirectionalLight(0xffd5bd, 1.05);
      fillLight.position.set(4, 1, -4);
      scene.add(fillLight);

      const modelRoot = new THREE.Group();
      scene.add(modelRoot);
      rendererRef.current = renderer;
      sceneRef.current = scene;
      cameraRef.current = camera;
      controlsRef.current = controls;
      modelRootRef.current = modelRoot;

      let frame = 0;
      const render = () => {
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          controls.update();
          renderer.render(scene, camera);
        });
      };
      controls.addEventListener('change', render);
      renderRef.current = render;
      render();

      return () => {
        if (frame) cancelAnimationFrame(frame);
        controls.removeEventListener('change', render);
        controls.dispose();
        renderer.dispose();
        scene.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((material) => { if (material.userData.atlasOwned) material.dispose(); });
        });
        renderRef.current = () => {};
        renderer.domElement.remove();
        rendererRef.current = null;
        sceneRef.current = null;
        cameraRef.current = null;
        controlsRef.current = null;
        modelRootRef.current = null;
      };
    } catch (error) {
      console.error('Unable to initialize the anatomy atlas WebGL renderer.', error);
      setWebglError(true);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    controls.mouseButtons.LEFT = panMode ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    controls.touches.ONE = panMode ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  }, [panMode, loading]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const resizeObserver = new ResizeObserver(() => {
      const renderer = rendererRef.current;
      const camera = cameraRef.current;
      if (!renderer || !camera || !container.clientWidth || !container.clientHeight) return;
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
      renderRef.current();
    });
    resizeObserver.observe(container);
    return () => resizeObserver.disconnect();
  }, []);

  useEffect(() => {
    const root = modelRootRef.current;
    if (root === null) return;
    const modelRoot: THREE.Group = root;
    let cancelled = false;
    async function loadAtlas() {
      setLoading(true);
      setModelError(false);
      clearModelRoot(modelRoot);
      if (!skeletonAssetUrl) {
        setModelError(true);
        setLoading(false);
        return;
      }

      const assets = await Promise.allSettled([
        loadCachedScene(skeletonAssetUrl).then((source) => ({ kind: 'skeleton' as const, scene: source.clone(true) })),
        ...musclesToLoad.map((muscle) => {
          const url = atlasAssetUrls[`../anatomy/${muscle.glb}`];
          return loadCachedScene(url).then((source) => ({ kind: 'muscle' as const, muscle, scene: source.clone(true) }));
        }),
      ]);
      if (cancelled) {
        assets.forEach((asset) => {
          if (asset.status === 'fulfilled') disposeScene(asset.value.scene);
        });
        return;
      }

      const rejected = assets.some((asset) => asset.status === 'rejected');
      assets.forEach((asset) => {
        if (asset.status !== 'fulfilled') return;
        const model = asset.value;
        model.scene.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          object.castShadow = true;
          object.receiveShadow = true;
          if (model.kind === 'skeleton') {
            object.userData.isSkeleton = true;
            object.material = new THREE.MeshStandardMaterial({
              color: 0xe9dfd0,
              roughness: 0.82,
              metalness: 0,
            });
          } else {
            object.userData.muscle_id = model.muscle.muscle_id;
            object.material = new THREE.MeshStandardMaterial({
              color: 0xc98e72,
              roughness: 0.78,
              metalness: 0,
            });
          }
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((material) => { material.userData.atlasOwned = true; });
        });
        modelRoot.add(model.scene);
      });

      const bounds = new THREE.Box3().setFromObject(modelRoot);
      if (bounds.isEmpty()) {
        setModelError(true);
        setLoading(false);
        return;
      }

      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      modelRoot.position.copy(center).negate();
      const fitSize = Math.max(size.x, size.y, size.z);
      const camera = cameraRef.current;
      if (camera && fitSize > 0) {
        cameraDistanceRef.current = (fitSize / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))) * 1.18;
        camera.far = cameraDistanceRef.current * 8;
        camera.updateProjectionMatrix();
        positionCamera(viewRef.current);
      }
      if (rejected) {
        console.error('Some anatomy atlas models could not be loaded.');
        setModelError(true);
      }
      updateMuscleColors();
      renderRef.current();
      setLoading(false);
    }

    void loadAtlas().catch((error: unknown) => {
      if (cancelled) return;
      console.error('Unable to load the anatomy atlas models.', error);
      setModelError(true);
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [positionCamera, musclesToLoad]);

  useEffect(() => {
    updateMuscleColors();
  }, [updateMuscleColors, loading]);

  useEffect(() => {
    if (!externalSelectedMuscleId) {
      const exerciseView: AtlasView = selectedExercise?.view === 'back' ? 'back' : 'front';
      viewRef.current = exerciseView;
      setView(exerciseView);
      return;
    }
    const muscle = availableMuscles.find((item) => item.muscle_id === externalSelectedMuscleId);
    setSelectedMuscle(externalSelectedMuscleId);
    if (muscle) {
      const muscleView: AtlasView = muscle.view === 'back' ? 'back' : 'front';
      viewRef.current = muscleView;
      setView(muscleView);
      positionCamera(muscleView);
    }
  }, [externalSelectedMuscleId, positionCamera, selectedExercise?.view]);

  const handleClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (ignoreClickRef.current) {
      ignoreClickRef.current = false;
      return;
    }
    const renderer = rendererRef.current;
    const camera = cameraRef.current;
    const root = modelRootRef.current;
    if (!renderer || !camera || !root) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const point = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycasterRef.current.setFromCamera(point, camera);
    const target = raycasterRef.current.intersectObjects(root.children, true)
      .find((hit) => typeof hit.object.userData.muscle_id === 'string')?.object;
    const muscleId = target?.userData.muscle_id as string | undefined;
    if (!muscleId) return;
    setSelectedMuscle(muscleId);
    setShowMuscleDetails(true);
    onMuscleSelect?.(muscleId);
  }, [onMuscleSelect]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    pointerStartRef.current = { x: event.clientX, y: event.clientY };
    ignoreClickRef.current = false;
  };
  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    pointerStartRef.current = null;
    if (!start) return;
    ignoreClickRef.current = Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5;
  };

  const changeView = (nextView: AtlasView) => {
    viewRef.current = nextView;
    setView(nextView);
    setShowMuscleDetails(false);
    positionCamera(nextView);
  };
  const zoom = (factor: number) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const direction = camera.position.clone().sub(controls.target).normalize();
    const distance = THREE.MathUtils.clamp(
      camera.position.distanceTo(controls.target) * factor,
      controls.minDistance,
      controls.maxDistance,
    );
    camera.position.copy(controls.target).addScaledVector(direction, distance);
    controls.update();
  };
  const resetSelection = () => {
    const next = musclesToLoad.find((muscle) => muscle.view === view)?.muscle_id ?? null;
    setSelectedMuscle(next);
    setShowMuscleDetails(true);
    onMuscleSelect?.(next);
    positionCamera(view);
  };

  const muscleInfo = selectedMuscle ? findMuscleById(selectedMuscle) : null;

  return (
    <div className="atlas3d-wrapper">
      <div className="atlas3d-controls">
        <button className={`atlas-view-btn ${view === 'front' ? 'is-active' : ''}`} onClick={() => changeView('front')}>
          {t('atlas.front')}
        </button>
        <button className={`atlas-view-btn ${view === 'back' ? 'is-active' : ''}`} onClick={() => changeView('back')}>
          {t('atlas.back')}
        </button>
        <button
          className={`atlas-mode-btn ${panMode ? 'is-active' : ''}`}
          aria-pressed={panMode}
          onClick={() => setPanMode((active) => !active)}
        >
          {panMode ? t('atlas.rotateMode') : t('atlas.moveMode')}
        </button>
        <label className="atlas-muscle-select">
          {t('atlas.selectMuscle')}
          <select
            value={availableMuscles.some((muscle) => muscle.muscle_id === selectedMuscle && muscle.view === view) ? selectedMuscle ?? '' : ''}
            onChange={(event) => {
              const muscleId = event.target.value || null;
              setSelectedMuscle(muscleId);
              setShowMuscleDetails(Boolean(muscleId));
              onMuscleSelect?.(muscleId);
            }}
          >
            <option value="">{t('atlas.chooseMuscle')}</option>
            {musclesToLoad.filter((muscle) => muscle.view === view).map((muscle) => (
              <option key={muscle.muscle_id} value={muscle.muscle_id}>{muscle.name_ru}</option>
            ))}
          </select>
        </label>
        <button className="atlas-reset-btn" onClick={resetSelection}>{t('atlas.reset')}</button>
        <button className="atlas-zoom-in" onClick={() => zoom(0.82)}>{t('atlas.zoomIn')}</button>
        <button className="atlas-zoom-out" onClick={() => zoom(1.22)}>{t('atlas.zoomOut')}</button>
      </div>
      <p className="atlas-gesture-hint">{t('atlas.gestureHint')}</p>
      <div
        ref={containerRef}
        className="atlas3d-container"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onClick={handleClick}
        aria-label={t('atlas.title')}
      />
      {loading && <div className="atlas3d-status" role="status">{t('atlas.loading')}</div>}
      {webglError && <div className="atlas3d-fallback" role="alert">{t('atlas.webglUnsupported')}</div>}
      {!webglError && modelError && <div className="atlas3d-status atlas3d-status--error" role="status">{t('atlas.loadError')}</div>}
      {unavailableMuscleNames.length > 0 && (
        <div className="atlas3d-status atlas3d-status--warning" role="note">
          {t('atlas.missingMuscles', { muscles: unavailableMuscleNames.join(', ') })}
        </div>
      )}
      {showMuscleDetails && !onMuscleSelect && muscleInfo && (
        <section className="atlas3d-info" aria-live="polite">
          <h3>{muscleInfo.name_ru}</h3>
          <p className="atlas3d-muscle-name">{muscleInfo.name_latin} · {muscleInfo.group}</p>
          <p><strong>{t('atlas.function')}:</strong> {muscleInfo.function}</p>
          <h4>{t('atlas.mainExercises')}</h4>
          {muscleExercises.length
            ? <ul className="atlas3d-exercises-list">{muscleExercises.map((exercise) => <li key={exercise.id}>{exercise.name_ru}</li>)}</ul>
            : <p className="muted">{t('atlas.noExercises')}</p>}
        </section>
      )}
    </div>
  );
}
