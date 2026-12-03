import { useEffect, useState } from 'react';
import { t } from '../i18n';
import attribution from '../anatomy/ATTRIBUTION.json';

export function AtlasAttribution() {
  const [isOpen, setIsOpen] = useState(false);
  const atlasAssets = attribution.assets.filter((asset) => asset.file.includes('atlas/'));

  useEffect(() => {
    if (!isOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [isOpen]);

  return (
    <>
      <button className="atlas-attribution-trigger" aria-haspopup="dialog" onClick={() => setIsOpen(true)}>
        {t('atlas.attributionTitle')}
      </button>
      {isOpen && (
        <div className="modal-overlay atlas-attribution-overlay" onClick={() => setIsOpen(false)}>
          <section
            className="modal atlas-attribution"
            role="dialog"
            aria-modal="true"
            aria-labelledby="atlas-attribution-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="atlas-attribution-title">{t('atlas.attributionTitle')}</h2>
            {atlasAssets.map((asset) => (
              <div className="atlas-attribution-source" key={asset.file}>
                <p className="atlas-source"><strong>{t('atlas.material')}:</strong> {asset.file}</p>
                <p className="atlas-author"><strong>{t('atlas.author')}:</strong> {asset.author}</p>
                <p className="atlas-license">
                  <strong>{t('atlas.license')}:</strong> {'licenseUrl' in asset && asset.licenseUrl
                    ? <a href={asset.licenseUrl} target="_blank" rel="noreferrer">{asset.license}</a>
                    : asset.license}
                </p>
                {'source' in asset && asset.source
                  ? <p className="atlas-url"><strong>{t('atlas.sourceUrl')}:</strong> <a href={asset.source} target="_blank" rel="noreferrer">{asset.source}</a></p>
                  : null}
                {'changes' in asset && asset.changes ? <p className="atlas-note">{asset.changes}</p> : null}
              </div>
            ))}
            <p className="atlas-note">{t('atlas.note')}</p>
            <button className="button button--dark button--wide" onClick={() => setIsOpen(false)}>
              {t('common.close')}
            </button>
          </section>
        </div>
      )}
    </>
  );
}
