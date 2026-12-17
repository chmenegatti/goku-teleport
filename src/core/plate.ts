// Validação do cenário vazio (clean plate).

export type PlateStatus = 'none' | 'valid' | 'invalid';

export interface PlateCheck {
  status: PlateStatus;
  reason?: string;
}

export interface PlateInfo {
  width: number;
  height: number;
  /** fração de pessoa detectada no momento da captura */
  personCoverage: number;
}

/** Valida um cenário capturado contra a câmera atual. */
export function validatePlate(
  plate: PlateInfo | null,
  camera: { width: number; height: number } | null,
  maxCoverage: number,
): PlateCheck {
  if (!plate) return { status: 'none', reason: 'Nenhum cenário capturado.' };
  if (!(plate.width > 0 && plate.height > 0)) return { status: 'invalid', reason: 'Imagem do cenário corrompida.' };
  if (plate.personCoverage > maxCoverage) {
    const pct = Math.round(plate.personCoverage * 1000) / 10;
    return { status: 'invalid', reason: `Pessoa detectada no cenário (${pct}% da imagem). Saia do quadro e capture de novo.` };
  }
  if (camera && camera.width > 0 && camera.height > 0) {
    const a = plate.width / plate.height;
    const b = camera.width / camera.height;
    if (Math.abs(a - b) / b > 0.02) {
      return {
        status: 'invalid',
        reason: `Proporção do cenário (${plate.width}×${plate.height}) difere da câmera (${camera.width}×${camera.height}). Capture de novo.`,
      };
    }
  }
  return { status: 'valid' };
}
