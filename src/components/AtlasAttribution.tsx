import { t } from '../i18n';

export function AtlasAttribution() {
  return (
    <div className="atlas-attribution">
      <h3>{t('atlas.attributionTitle')}</h3>
      <p className="atlas-source"><strong>{t('atlas.source')}:</strong> BodyParts3D</p>
      <p className="atlas-author"><strong>{t('atlas.author')}:</strong> {t('atlas.authorValue')}</p>
      <p className="atlas-license"><strong>{t('atlas.license')}:</strong> {t('atlas.licenseValue')}</p>
      <p className="atlas-url"><strong>{t('atlas.sourceUrl')}:</strong> <a href="https://dbarchive.biosciencedbc.jp/en/bodyparts3d/" target="_blank" rel="noreferrer">dbarchive.biosciencedbc.jp/en/bodyparts3d/</a></p>
      <p className="atlas-note">{t('atlas.note')}</p>
    </div>
  );
}
