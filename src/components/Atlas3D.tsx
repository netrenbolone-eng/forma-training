import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Raycaster } from 'three';
import { findMuscleById, getMuscleColor, getMuscleColorRole } from '../lib/atlas';
import { t } from '../i18n';
import type { ExerciseRecord } from '../lib/agent';

type AtlasView = 'front' | 'back';
type AtlasMode = 'muscles' | 'skeleton' | 'both';

interface Atlas3DProps {
  selectedExercise?: ExerciseRecord | null;
  onMuscleSelect?: (muscle_id: string) => void;
}

export function Atlas3D({ selectedExercise, onMuscleSelect }: Atlas3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const meshMapRef = useRef<Map<string, THREE.Mesh>>(new Map());
  const loaderRef = useRef(new GLTFLoader());
  const raycasterRef = useRef(new Raycaster());
  const [webglError, setWebglError] = useState(false);
  const [view, setView] = useState<AtlasView>('front');
  const [mode, setMode] = useState<AtlasMode>('muscles');
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(null);

  const primaryIds = useMemo(() => selectedExercise?.primary ?? [], [selectedExercise]);
  const synergistIds = useMemo(() => selectedExercise?.synergists ?? [], [selectedExercise]);
  const antagonistIds = useMemo(() => selectedExercise?.antagonists ?? [], [selectedExercise]);

  const initThree = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    try {
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setSize(container.clientWidth, container.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xf5f6f7);

      const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 100);
      camera.position.set(0, 0, 3);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.05;
      controls.rotateSpeed = 0.8;
      controls.zoomSpeed = 0.8;
      controls.minDistance = 1.5;
      controls.maxDistance = 6;

      const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
      scene.add(ambientLight);

      const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
      dirLight.position.set(2, 4, 3);
      dirLight.castShadow = true;
      scene.add(dirLight);

      const backLight = new THREE.DirectionalLight(0xffffff, 0.4);
      backLight.position.set(-2, -2, -2);
      scene.add(backLight);

      rendererRef.current = renderer;
      sceneRef.current = scene;
      cameraRef.current = camera;
      controlsRef.current = controls;

      animate();
    } catch {
      setWebglError(true);
    }
  }, []);

  useEffect(() => {
    initThree();
    return () => {
      if (rendererRef.current) {
        rendererRef.current.dispose();
        rendererRef.current = null;
      }
      if (sceneRef.current) {
        sceneRef.current.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            (obj as THREE.Mesh).geometry.dispose();
            if ((obj as THREE.Mesh).material) {
              const mat = (obj as THREE.Mesh).material as THREE.Material[];
              (Array.isArray(mat) ? mat : [mat]).forEach((m) => m.dispose());
            }
          }
        });
        sceneRef.current = null;
      }
      controlsRef.current = null;
      cameraRef.current = null;
      meshMapRef.current.clear();
    };
  }, [initThree]);

  useEffect(() => {
    if (!rendererRef.current || !cameraRef.current || !controlsRef.current) return;
    const container = containerRef.current;
    if (!container) return;
    cameraRef.current.aspect = container.clientWidth / container.clientHeight;
    cameraRef.current.updateProjectionMatrix();
    rendererRef.current.setSize(container.clientWidth, container.clientHeight);
  }, []);

  function animate() {
    if (!rendererRef.current || !sceneRef.current || !cameraRef.current || !controlsRef.current) return;
    controlsRef.current.update();
    rendererRef.current.render(sceneRef.current, cameraRef.current);
    requestAnimationFrame(animate);
  }

  function clearScene() {
    if (!sceneRef.current) return;
    meshMapRef.current.forEach((mesh) => {
      sceneRef.current?.remove(mesh);
    });
    meshMapRef.current.clear();
  }

  const handleClick = useCallback((event: MouseEvent) => {
    if (!sceneRef.current || !cameraRef.current || !rendererRef.current) return;
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    raycasterRef.current.setFromCamera(new THREE.Vector2(x, y), cameraRef.current);
    const intersects = raycasterRef.current.intersectObjects(sceneRef.current.children, true);

    if (intersects.length > 0) {
      let target: THREE.Object3D | null = intersects[0].object;
      while (target && target.parent && target.parent !== sceneRef.current) {
        target = target.parent;
      }
      if (target && (target as THREE.Mesh).isMesh) {
        const muscle_id = (target as THREE.Mesh).userData.muscle_id as string;
        setSelectedMuscle(muscle_id);
        onMuscleSelect?.(muscle_id);
      }
    } else {
      setSelectedMuscle(null);
    }
  }, [onMuscleSelect]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.addEventListener('click', handleClick);
    return () => container.removeEventListener('click', handleClick);
  }, [handleClick]);

  const loadMuscleGroup = useCallback(async (group: string, atlasView: AtlasView) => {
    const scene = sceneRef.current;
    if (!scene) return;

    const muscles = (window as any).__ATLAS_MUSCLES ?? [];
    const groupMuscles = muscles.filter((m: any) => m.group === group && m.view === atlasView);

    for (const muscle of groupMuscles) {
      if (meshMapRef.current.has(muscle.muscle_id)) continue;
      try {
        const gltf = await loaderRef.current.loadAsync(muscle.glb);
        const mesh = gltf.scene.children[0] as THREE.Mesh;
        if (!mesh) continue;
        mesh.name = muscle.muscle_id;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData = { muscle_id: muscle.muscle_id, name_ru: muscle.name_ru };

        const role = getMuscleColorRole(muscle.muscle_id, primaryIds, synergistIds, antagonistIds);
        mesh.material = new THREE.MeshStandardMaterial({
          color: getMuscleColor(role),
          metalness: 0.1,
          roughness: 0.8,
        });

        scene.add(mesh);
        meshMapRef.current.set(muscle.muscle_id, mesh);
      } catch {
        // Skip missing GLB, continue with others
      }
    }
  }, [primaryIds, synergistIds, antagonistIds]);

  useEffect(() => {
    if (!sceneRef.current) return;
    clearScene();
    const muscleGroups = ['Грудь', 'Руки', 'Ноги', 'Спина', 'Плечи', 'Кор'];
    muscleGroups.forEach((g) => void loadMuscleGroup(g, view));
  }, [view, loadMuscleGroup]);

  useEffect(() => {
    if (!rendererRef.current) return;
    animate();
  }, []);

  const resetSelection = () => {
    setSelectedMuscle(null);
  };

  const muscleInfo = selectedMuscle ? findMuscleById(selectedMuscle) : null;

  const width = containerRef.current?.clientWidth ?? 400;
  const height = containerRef.current?.clientHeight ?? 500;

  return (
    <div className="atlas3d-wrapper">
      <div className="atlas3d-controls">
        <button className={`atlas-view-btn ${view === 'front' ? 'is-active' : ''}`} onClick={() => setView('front')}>
          {t('atlas.front')}
        </button>
        <button className={`atlas-view-btn ${view === 'back' ? 'is-active' : ''}`} onClick={() => setView('back')}>
          {t('atlas.back')}
        </button>
        <button className="atlas-mode-btn" onClick={() => setMode(mode === 'muscles' ? 'skeleton' : 'muscles')}>
          {mode === 'muscles' ? t('atlas.skeleton') : t('atlas.muscles')}
        </button>
        <button className="atlas-reset-btn" onClick={resetSelection}>{t('atlas.reset')}</button>
        <button className="atlas-zoom-in" onClick={() => {
          const cam = cameraRef.current;
          if (cam) cam.position.z = Math.max(1.5, cam.position.z - 0.5);
        }}>{t('atlas.zoomIn')}</button>
        <button className="atlas-zoom-out" onClick={() => {
          const cam = cameraRef.current;
          if (cam) cam.position.z = Math.min(6, cam.position.z + 0.5);
        }}>{t('atlas.zoomOut')}</button>
      </div>
      <div ref={containerRef} className="atlas3d-container" style={{ width, height }} />
      {webglError && (
        <div className="atlas3d-fallback">
          <p>{t('atlas.webglUnsupported')}</p>
        </div>
      )}
      {muscleInfo && (
        <div className="atlas3d-info">
          <h3>{muscleInfo.name_ru}</h3>
          <p><strong>{t('atlas.latin')}:</strong> {muscleInfo.name_latin}</p>
          <p><strong>{t('atlas.origin')}:</strong> {muscleInfo.origin}</p>
          <p><strong>{t('atlas.insertion')}:</strong> {muscleInfo.insertion}</p>
          <p><strong>{t('atlas.function')}:</strong> {muscleInfo.function}</p>
        </div>
      )}
    </div>
  );
}
