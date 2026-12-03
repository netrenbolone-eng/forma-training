# Asset sources and licensing

This inventory documents resources currently shipped in the repository. It distinguishes verified third-party rights from project-created content and items whose provenance is not documented. A local file or a free download is not, by itself, evidence of commercial-use permission.

## Z-Anatomy / BodyParts3D 3D skeleton and muscle atlas

- **Sources:** [Z-Anatomy](https://github.com/LluisV/Z-Anatomy/tree/6c7f9016bd5899ac8edafd31b9900c151df42ed6/Resources/Models) by Lluís Vinent and [BodyParts3D](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/) by The Database Center for Life Science. The FBX files are pinned to Z-Anatomy commit `6c7f9016bd5899ac8edafd31b9900c151df42ed6`.
- **Licenses:** Z-Anatomy: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); BodyParts3D: [CC BY-SA 2.1 Japan](https://creativecommons.org/licenses/by-sa/2.1/jp/), as specified by the Z-Anatomy model license notice.
- **Reuse conditions:** Both licenses permit commercial use and redistribution with attribution, change notices, and ShareAlike. The adapted atlas GLBs retain the source attributions and are distributed with their applicable ShareAlike terms. This inventory does not make a legal determination about the application as a whole.
- **Attribution:** The in-app attribution and `src/anatomy/ATTRIBUTION.json` name both creators, link the sources and licenses, and describe the changes.
- **Included files:** `src/anatomy/atlas/skeleton.glb`, 28 muscle-group GLBs, `manifest.json`, and `ATTRIBUTION.json`. The atlas contains 275 selected skeletal meshes and mapped geometry for all 28 reference muscle groups.
- **Transformation:** `SkeletalSystem100.fbx` and `MuscularSystem100.fbx` are converted to GLB with world transforms baked in, a shared normalization, and left/right anatomy preserved. Duplicate vertices are welded and normals recalculated. Rebuild with `npm run process-atlas -- --all`; the conversion is in `scripts/convert-z-anatomy-to-glb.mjs`.
- **Coverage note:** Every muscle in `src/anatomy/muscles.json` has a mapped local mesh. Group mappings use named structures from the model; the exercise interface does not substitute an unrelated muscle when a source mesh is unavailable.

## FORMA 2D anatomy maps

- **Original:** Created for this repository; `src/anatomy/front.svg` and `src/anatomy/back.svg`.
- **License/rights:** The repository identifies these as project-created diagrams in `src/anatomy/ATTRIBUTION.json`; no external image source is recorded.
- **Commercial use and redistribution:** No third-party license is applicable based on the recorded provenance. Verify the project's ownership/authorization before external commercial distribution.
- **Attribution:** “FORMA project team” as recorded in `src/anatomy/ATTRIBUTION.json`.
- **Transformation:** The diagrams are inline SVG with separate muscle-group layers for selection and highlighting. No external raster images are embedded.

## Exercise catalogue and muscle reference

- **Files:** `src/data/exercises.json` (85 exercise records) and `src/anatomy/muscles.json` (28 reference entries).
- **Original/source:** These files are present in the repository. Their records do not contain source URLs, authors, or per-record license metadata. RepDB and other open datasets were listed as research leads in the task, but are **not** claimed as the source of these current files.
- **License and commercial use:** Not verifiable from repository metadata. Do not treat this catalogue or reference text as cleared third-party content for commercial distribution until the originating source and license are documented. Names and muscle mappings are not attributed to an unverified external database here.
- **Changes:** No external records were downloaded or transformed as part of this inventory.

## Icons and equipment illustrations

- The interface icons are implemented in `src/components/Icons.tsx`; no separately downloaded icon pack or equipment image set is recorded.
- No independent third-party icon license or attribution is therefore claimed.

## Offline availability

Anatomy SVG and GLB files are local repository assets and are bundled with the app. A service-worker/PWA install may still need an initial successful download before those bundled resources are available offline in a browser; native Capacitor builds package the built assets.

