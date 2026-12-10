import { DEFAULT_MENSAJE_VALIDEZ } from './cotizacion.js';

export const STORAGE_KEY_COTIZACIONES = 'bluher_cotizaciones_borradores_v1';
export const MAX_COTIZACIONES_GUARDADAS = 10;

function getStorageSafe(storageOverride) {
  if (storageOverride) return storageOverride;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Compacta una cotización para guardar solo lo esencial (aprox. 400-700 bytes cada una).
 */
export function compactarBorradorCotizacion(draft) {
  if (!draft) return null;

  const itemsCompactos = Array.isArray(draft.items)
    ? draft.items
        .filter((i) => i && i.key && (Number(i.cantidad) || 0) > 0)
        .map((i) => {
          const item = {
            k: String(i.key),
            q: Math.floor(Number(i.cantidad) || 0)
          };
          if (i.precioCustom !== null && i.precioCustom !== undefined && String(i.precioCustom).trim() !== '') {
            item.p = String(i.precioCustom).trim();
          }
          return item;
        })
    : [];

  let clienteCompacto = null;
  if (draft.cliente && draft.cliente.nombre && String(draft.cliente.nombre).trim()) {
    clienteCompacto = {
      n: String(draft.cliente.nombre).trim().slice(0, 120),
      c: draft.cliente.cedula ? String(draft.cliente.cedula).trim().slice(0, 30) : '',
      t: draft.cliente.telefono ? String(draft.cliente.telefono).trim().slice(0, 30) : '',
      d: draft.cliente.direccion ? String(draft.cliente.direccion).trim().slice(0, 260) : '',
      cr: draft.cliente.courier ? String(draft.cliente.courier).trim().slice(0, 30) : '',
      td: draft.cliente.tipoDespacho ? String(draft.cliente.tipoDespacho).trim().slice(0, 30) : ''
    };
  }

  const out = {
    id: String(draft.id || `cot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    et: String(draft.etiqueta || clienteCompacto?.n || 'Cotización sin nombre').trim().slice(0, 60),
    ts: Number(draft.updatedAt) || Date.now(),
    it: itemsCompactos
  };

  if (clienteCompacto) out.cl = clienteCompacto;
  if (draft.descuentoExtra && String(draft.descuentoExtra).trim() !== '' && Number(draft.descuentoExtra) > 0) {
    out.ds = String(draft.descuentoExtra).trim();
  }
  if (draft.tipoEnvio && draft.tipoEnvio !== 'ninguno') out.te = String(draft.tipoEnvio);
  if (draft.agenciaEnvio && String(draft.agenciaEnvio).trim()) out.ag = String(draft.agenciaEnvio).trim();
  if (draft.costoEnvio && String(draft.costoEnvio).trim() !== '' && Number(draft.costoEnvio) > 0) {
    out.ce = String(draft.costoEnvio).trim();
  }
  if (draft.zonaDelivery && draft.zonaDelivery.nombre) {
    out.zd = {
      id: String(draft.zonaDelivery.id || ''),
      n: String(draft.zonaDelivery.nombre).trim().slice(0, 80),
      p: Number(draft.zonaDelivery.precio) || 0
    };
  }
  if (
    draft.mensajeValidez !== undefined &&
    String(draft.mensajeValidez).trim() !== DEFAULT_MENSAJE_VALIDEZ
  ) {
    out.mv = String(draft.mensajeValidez).trim().slice(0, 160);
  }

  return out;
}

/**
 * Expande un borrador compacto al formato usado por CotizacionRapida.
 */
export function expandirBorradorCotizacion(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;

  const items = Array.isArray(raw.it)
    ? raw.it
        .filter((i) => i && i.k && (Number(i.q) || 0) > 0)
        .map((i) => {
          const [nombre = '', presentacion = ''] = String(i.k).split('|');
          return {
            key: String(i.k),
            nombre,
            presentacion,
            cantidad: Math.floor(Number(i.q) || 0),
            precioCustom: i.p !== undefined && i.p !== null && i.p !== '' ? String(i.p) : null
          };
        })
    : [];

  const cliente = raw.cl
    ? {
        nombre: raw.cl.n || '',
        cedula: raw.cl.c || '',
        telefono: raw.cl.t || '',
        direccion: raw.cl.d || '',
        courier: raw.cl.cr || '',
        tipoDespacho: raw.cl.td || ''
      }
    : null;

  return {
    id: String(raw.id),
    etiqueta: raw.et || cliente?.nombre || 'Cotización',
    updatedAt: Number(raw.ts) || Date.now(),
    cliente,
    items,
    descuentoExtra: raw.ds || '',
    tipoEnvio: raw.te || 'ninguno',
    agenciaEnvio: raw.ag || '',
    costoEnvio: raw.ce || '',
    zonaDelivery: raw.zd
      ? { id: raw.zd.id || '', nombre: raw.zd.n || '', precio: Number(raw.zd.p) || 0 }
      : null,
    mensajeValidez: raw.mv !== undefined ? raw.mv : DEFAULT_MENSAJE_VALIDEZ
  };
}

export function cargarBorradoresCotizacion(storageOverride) {
  const storage = getStorageSafe(storageOverride);
  if (!storage) return [];
  try {
    const rawStr = storage.getItem(STORAGE_KEY_COTIZACIONES);
    if (!rawStr) return [];
    const parsed = JSON.parse(rawStr);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(expandirBorradorCotizacion)
      .filter(Boolean)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, MAX_COTIZACIONES_GUARDADAS);
  } catch {
    return [];
  }
}

function persistirBorradores(listaExpandida, storageOverride) {
  const storage = getStorageSafe(storageOverride);
  if (!storage) return { ok: false, error: 'storage_unavailable', lista: listaExpandida };
  const compactados = listaExpandida
    .slice(0, MAX_COTIZACIONES_GUARDADAS)
    .map(compactarBorradorCotizacion)
    .filter(Boolean);
  try {
    storage.setItem(STORAGE_KEY_COTIZACIONES, JSON.stringify(compactados));
    return {
      ok: true,
      lista: compactados.map(expandirBorradorCotizacion).filter(Boolean)
    };
  } catch (err) {
    return { ok: false, error: err?.name || 'quota_error', lista: listaExpandida };
  }
}

/**
 * Guarda o actualiza un borrador respetando el límite máximo de 10 cotizaciones.
 */
export function guardarBorradorCotizacion(borrador, storageOverride) {
  const actuales = cargarBorradoresCotizacion(storageOverride);
  const existeIdx = borrador.id ? actuales.findIndex((b) => b.id === borrador.id) : -1;

  if (existeIdx === -1 && actuales.length >= MAX_COTIZACIONES_GUARDADAS) {
    return {
      ok: false,
      error: 'limit_reached',
      max: MAX_COTIZACIONES_GUARDADAS,
      lista: actuales
    };
  }

  const nuevoRegistro = {
    ...borrador,
    id: borrador.id || `cot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    updatedAt: Date.now()
  };

  const siguienteLista =
    existeIdx >= 0
      ? actuales.map((b, idx) => (idx === existeIdx ? nuevoRegistro : b))
      : [nuevoRegistro, ...actuales];

  siguienteLista.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const res = persistirBorradores(siguienteLista, storageOverride);
  return {
    ...res,
    guardado: nuevoRegistro
  };
}

export function eliminarBorradorCotizacion(id, storageOverride) {
  const actuales = cargarBorradoresCotizacion(storageOverride);
  const filtrados = actuales.filter((b) => b.id !== id);
  return persistirBorradores(filtrados, storageOverride);
}
