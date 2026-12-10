import { normalizeSearchText } from './cotizacion.js';

/**
 * Tarifario base de Delivery en Caracas (limpio, sin duplicados ni errores de tipeo;
 * en zonas con tarifas repetidas en el Excel se conserva la tarifa más alta).
 */
export const DEFAULT_ZONAS_DELIVERY = [
  // $2 (8 zonas)
  { id: 'z_av_andres_bello', nombre: 'Av. Andrés Bello', precio: 2, alias: '' },
  { id: 'z_av_francisco_solano', nombre: 'Av. Francisco Solano López', precio: 2, alias: 'Solano' },
  { id: 'z_av_libertador', nombre: 'Av. Libertador', precio: 2, alias: '' },
  { id: 'z_chacaito', nombre: 'Chacaíto', precio: 2, alias: '' },
  { id: 'z_final_av_libertador', nombre: 'Final Av. Libertador', precio: 2, alias: '' },
  { id: 'z_la_florida', nombre: 'La Florida', precio: 2, alias: '' },
  { id: 'z_plaza_venezuela', nombre: 'Plaza Venezuela', precio: 2, alias: '' },
  { id: 'z_sabana_grande', nombre: 'Sabana Grande', precio: 2, alias: '' },

  // $3 (28 zonas)
  { id: 'z_alta_vista_globovision', nombre: 'Alta Vista (Cerca de Globovisión)', precio: 3, alias: 'Globovision' },
  { id: 'z_av_baralt', nombre: 'Av. Baralt', precio: 3, alias: '' },
  { id: 'z_av_francisco_miranda', nombre: 'Av. Francisco de Miranda', precio: 3, alias: '' },
  { id: 'z_av_roosevelt', nombre: 'Av. Roosevelt', precio: 3, alias: '' },
  { id: 'z_av_urdaneta', nombre: 'Av. Urdaneta', precio: 3, alias: '' },
  { id: 'z_av_victoria', nombre: 'Av. Victoria', precio: 3, alias: '' },
  { id: 'z_bella_vista', nombre: 'Bella Vista', precio: 3, alias: '' },
  { id: 'z_bellas_artes', nombre: 'Bellas Artes', precio: 3, alias: '' },
  { id: 'z_bello_monte', nombre: 'Bello Monte', precio: 3, alias: '' },
  { id: 'z_campo_claro', nombre: 'Campo Claro', precio: 3, alias: '' },
  { id: 'z_chacao', nombre: 'Chacao', precio: 3, alias: '' },
  { id: 'z_colinas_bello_monte', nombre: 'Colinas de Bello Monte', precio: 3, alias: '' },
  { id: 'z_el_recreo', nombre: 'El Recreo', precio: 3, alias: '' },
  { id: 'z_el_rosal', nombre: 'El Rosal', precio: 3, alias: '' },
  { id: 'z_la_campina', nombre: 'La Campiña', precio: 3, alias: '' },
  { id: 'z_la_candelaria', nombre: 'La Candelaria', precio: 3, alias: 'Candelaria' },
  { id: 'z_la_castellana', nombre: 'La Castellana', precio: 3, alias: 'Castellana' },
  { id: 'z_las_mercedes', nombre: 'Las Mercedes', precio: 3, alias: 'Mercedes' },
  { id: 'z_los_chaguaramos', nombre: 'Los Chaguaramos', precio: 3, alias: 'Chaguaramos' },
  { id: 'z_los_proceres', nombre: 'Los Próceres', precio: 3, alias: 'Proceres' },
  { id: 'z_los_simbolos', nombre: 'Los Símbolos', precio: 3, alias: 'Simbolos' },
  { id: 'z_montecristo', nombre: 'Montecristo', precio: 3, alias: '' },
  { id: 'z_parque_central', nombre: 'Parque Central', precio: 3, alias: '' },
  { id: 'z_quinta_crespo', nombre: 'Quinta Crespo', precio: 3, alias: 'Municipio Libertador' },
  { id: 'z_san_bernardino', nombre: 'San Bernardino', precio: 3, alias: 'San Benardino' },
  { id: 'z_santa_monica', nombre: 'Santa Mónica', precio: 3, alias: '' },
  { id: 'z_santa_teresa', nombre: 'Santa Teresa', precio: 3, alias: '' },
  { id: 'z_torre_previsora', nombre: 'Torre Previsora', precio: 3, alias: 'Previsora' },

  // $4 (31 zonas)
  { id: 'z_alta_florida', nombre: 'Alta Florida', precio: 4, alias: '' },
  { id: 'z_altamira', nombre: 'Altamira', precio: 4, alias: '' },
  { id: 'z_av_araure_machango', nombre: 'Av. Araure (Res. Machango)', precio: 4, alias: 'Residencias Machango' },
  { id: 'z_av_fuerzas_armadas', nombre: 'Av. Fuerzas Armadas', precio: 4, alias: '' },
  { id: 'z_av_lecuna_teatros', nombre: 'Av. Lecuna (Teatros)', precio: 4, alias: 'Teatros' },
  { id: 'z_av_romulo_gallegos', nombre: 'Av. Rómulo Gallegos', precio: 4, alias: 'Horizonte, Televen, Romulos Gallegos' },
  { id: 'z_av_veracruz', nombre: 'Av. Veracruz', precio: 4, alias: '' },
  { id: 'z_boleita_norte', nombre: 'Boleíta Norte', precio: 4, alias: 'Boleita' },
  { id: 'z_capuchinos', nombre: 'Capuchinos', precio: 4, alias: 'Capuchino' },
  { id: 'z_caurimare', nombre: 'Caurimare', precio: 4, alias: '' },
  { id: 'z_chuao', nombre: 'Chuao', precio: 4, alias: '' },
  { id: 'z_colinas_san_roman', nombre: 'Colinas de San Román', precio: 4, alias: 'San Roman' },
  { id: 'z_cubo_negro', nombre: 'Cubo Negro', precio: 4, alias: '' },
  { id: 'z_el_cementerio_roosevelt', nombre: 'El Cementerio (Av. Roosevelt)', precio: 4, alias: 'Cementerio, Roosvetl' },
  { id: 'z_el_marques', nombre: 'El Marqués', precio: 4, alias: 'Marques' },
  { id: 'z_hotel_campo_alegre', nombre: 'Hotel Campo Alegre', precio: 4, alias: 'Campo Alegre' },
  { id: 'z_la_bandera', nombre: 'La Bandera', precio: 4, alias: '' },
  { id: 'z_la_california', nombre: 'La California', precio: 4, alias: 'California' },
  { id: 'z_la_carlota', nombre: 'La Carlota', precio: 4, alias: '' },
  { id: 'z_la_pastora', nombre: 'La Pastora', precio: 4, alias: 'Pastora' },
  { id: 'z_los_cortijos', nombre: 'Los Cortijos', precio: 4, alias: 'Cortijos' },
  { id: 'z_los_dos_caminos', nombre: 'Los Dos Caminos', precio: 4, alias: 'Dos Caminos' },
  { id: 'z_los_palos_grandes', nombre: 'Los Palos Grandes', precio: 4, alias: 'Palos Grandes' },
  { id: 'z_los_ruices', nombre: 'Los Ruices', precio: 4, alias: 'Ruices' },
  { id: 'z_san_martin', nombre: 'San Martín', precio: 4, alias: '' },
  { id: 'z_santa_eduvigis', nombre: 'Santa Eduvigis', precio: 4, alias: 'Sta Eduvigis, Santa Eduviges' },
  { id: 'z_santa_marta', nombre: 'Santa Marta', precio: 4, alias: '' },
  { id: 'z_santa_rosa_de_lima', nombre: 'Santa Rosa de Lima', precio: 4, alias: '' },
  { id: 'z_santa_rosalia', nombre: 'Santa Rosalía', precio: 4, alias: '' },
  { id: 'z_torre_provincial_chacao', nombre: 'Torre A Provincial (Metro Chacao)', precio: 4, alias: 'Frente Estacion Metro Chacao, Banco Provincial' },
  { id: 'z_unicentro_el_marques', nombre: 'Unicentro El Marqués', precio: 4, alias: 'Unicentro' },

  // $5 (20 zonas)
  { id: 'z_23_de_enero', nombre: '23 de Enero', precio: 5, alias: '' },
  { id: 'z_23_enero_cuartel_montana', nombre: '23 de Enero (Cuartel de la Montaña)', precio: 5, alias: 'Cuartel de la Montana, Cuartes' },
  { id: 'z_agua_salud', nombre: 'Agua Salud', precio: 5, alias: '' },
  { id: 'z_alameda', nombre: 'Alameda', precio: 5, alias: 'La Alameda' },
  { id: 'z_altagracia', nombre: 'Altagracia', precio: 5, alias: '' },
  { id: 'z_capitolio', nombre: 'Capitolio', precio: 5, alias: '' },
  { id: 'z_cc_plaza_las_americas', nombre: 'C.C. Plaza Las Américas', precio: 5, alias: 'Centro Comercial Plaza Las Americas' },
  { id: 'z_centro', nombre: 'Centro', precio: 5, alias: 'Centro Caracas' },
  { id: 'z_coche', nombre: 'Coche', precio: 5, alias: '' },
  { id: 'z_concresa', nombre: 'Concresa', precio: 5, alias: '' },
  { id: 'z_el_cafetal', nombre: 'El Cafetal', precio: 5, alias: 'Cafetal' },
  { id: 'z_el_valle', nombre: 'El Valle', precio: 5, alias: '' },
  { id: 'z_fuerte_tiuna', nombre: 'Fuerte Tiuna', precio: 5, alias: '' },
  { id: 'z_hospital_universitario', nombre: 'Hospital Universitario', precio: 5, alias: 'UCV, Clinico' },
  { id: 'z_jardines_del_valle', nombre: 'Jardines del Valle', precio: 5, alias: '' },
  { id: 'z_la_hoyada', nombre: 'La Hoyada', precio: 5, alias: 'Hoyada' },
  { id: 'z_mercado_merposur', nombre: 'Mercado Merposur', precio: 5, alias: 'Merposur, Meracdo' },
  { id: 'z_residencia_san_andres', nombre: 'Residencia San Andrés', precio: 5, alias: 'San Andres' },
  { id: 'z_santa_paula', nombre: 'Santa Paula', precio: 5, alias: '' },
  { id: 'z_valle_abajo', nombre: 'Valle Abajo', precio: 5, alias: '' },

  // $6 (25 zonas)
  { id: 'z_alto_hatillo', nombre: 'Alto Hatillo', precio: 6, alias: '' },
  { id: 'z_alto_prado', nombre: 'Alto Prado', precio: 6, alias: '' },
  { id: 'z_av_principal_cuartel_catia', nombre: 'Av. Principal El Cuartel (Catia)', precio: 6, alias: 'El Cuartel' },
  { id: 'z_baruta', nombre: 'Baruta', precio: 6, alias: '' },
  { id: 'z_carapita', nombre: 'Carapita', precio: 6, alias: '' },
  { id: 'z_caricuao', nombre: 'Caricuao', precio: 6, alias: '' },
  { id: 'z_catia', nombre: 'Catia', precio: 6, alias: '' },
  { id: 'z_el_hatillo', nombre: 'El Hatillo', precio: 6, alias: 'Hatillo' },
  { id: 'z_el_llanito', nombre: 'El Llanito', precio: 6, alias: 'Llanito' },
  { id: 'z_el_paraiso_india', nombre: 'El Paraíso (Redoma de la India)', precio: 6, alias: 'Redoma de la India, Paraiso' },
  { id: 'z_gato_negro', nombre: 'Gato Negro', precio: 6, alias: '' },
  { id: 'z_la_tahona', nombre: 'La Tahona', precio: 6, alias: 'Tahona' },
  { id: 'z_la_vega', nombre: 'La Vega', precio: 6, alias: '' },
  { id: 'z_la_yaguara', nombre: 'La Yaguara', precio: 6, alias: 'Yaguara' },
  { id: 'z_los_samanes', nombre: 'Los Samanes', precio: 6, alias: 'Samanes' },
  { id: 'z_montalban', nombre: 'Montalbán', precio: 6, alias: '' },
  { id: 'z_perez_bonalde', nombre: 'Pérez Bonalde', precio: 6, alias: '' },
  { id: 'z_petare', nombre: 'Petare', precio: 6, alias: '' },
  { id: 'z_plaza_sucre', nombre: 'Plaza Sucre', precio: 6, alias: '' },
  { id: 'z_prado_del_este', nombre: 'Prado del Este', precio: 6, alias: 'Padro del Este, Prados del Este' },
  { id: 'z_propatria', nombre: 'Propatria', precio: 6, alias: '' },
  { id: 'z_ruiz_pineda', nombre: 'Ruiz Pineda', precio: 6, alias: '' },
  { id: 'z_santa_fe', nombre: 'Santa Fe', precio: 6, alias: '' },
  { id: 'z_terrazas_del_avila', nombre: 'Terrazas del Ávila', precio: 6, alias: '' },
  { id: 'z_urb_miranda', nombre: 'Urb. Miranda', precio: 6, alias: 'Urbanizacion Miranda' },

  // $7 (9 zonas)
  { id: 'z_antimano', nombre: 'Antímano', precio: 7, alias: '' },
  { id: 'z_cumbres_curumo', nombre: 'Cumbres de Curumo', precio: 7, alias: 'Cumbres Curumo' },
  { id: 'z_el_cigarral', nombre: 'El Cigarral', precio: 7, alias: 'Cigarral, Cirgarral' },
  { id: 'z_la_lagunita', nombre: 'La Lagunita', precio: 7, alias: 'Lagunita' },
  { id: 'z_la_trinidad', nombre: 'La Trinidad', precio: 7, alias: 'Trinidad' },
  { id: 'z_la_urbina', nombre: 'La Urbina', precio: 7, alias: 'Urbina' },
  { id: 'z_los_naranjos', nombre: 'Los Naranjos', precio: 7, alias: 'Naranjos' },
  { id: 'z_macaracuay', nombre: 'Macaracuay', precio: 7, alias: '' },
  { id: 'z_palo_verde', nombre: 'Palo Verde', precio: 7, alias: '' },

  // $8 (1 zona)
  { id: 'z_manzanares', nombre: 'Manzanares', precio: 8, alias: 'Manzanarez' }
];

/**
 * Normaliza un nombre de zona para comparación antiduplicados:
 * sin tildes, sin signos y sin artículos o prefijos repetitivos al inicio.
 */
export function normalizarClaveZona(texto = '') {
  return normalizeSearchText(texto)
    .replace(/[.,()/-]+/g, ' ')
    .replace(/\b(sta|santa)\b/g, 'santa')
    .replace(/\b(avenida|av)\b/g, 'av')
    .replace(/\b(urbanizacion|urb)\b/g, 'urb')
    .replace(/\b(residencias|res)\b/g, 'res')
    .replace(/\b(centro comercial|cc)\b/g, 'cc')
    .replace(/^(el|la|los|las)\s+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function ordenarZonasDelivery(zonas = []) {
  return [...zonas].sort((a, b) => {
    const pA = Number(a.precio) || 0;
    const pB = Number(b.precio) || 0;
    if (pA !== pB) return pA - pB;
    return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
  });
}

/**
 * Detecta si una zona nueva colisiona con una existente (por nombre o alias normalizado).
 */
export function detectarZonaDuplicada(zonas = [], nombreNuevo = '', excluirId = null) {
  const claveNueva = normalizarClaveZona(nombreNuevo);
  if (!claveNueva) return null;

  for (const z of zonas) {
    if (excluirId && z.id === excluirId) continue;
    const claveExistente = normalizarClaveZona(z.nombre);
    if (claveExistente && claveExistente === claveNueva) {
      return z;
    }
    if (z.alias) {
      const aliasList = String(z.alias)
        .split(',')
        .map((a) => normalizarClaveZona(a))
        .filter(Boolean);
      if (aliasList.includes(claveNueva)) {
        return z;
      }
    }
  }
  return null;
}

/**
 * Búsqueda predictiva rápida tolerante a tildes, mayúsculas y múltiples palabras
 * sobre nombre y alias de cada zona.
 */
export function buscarZonasDelivery(zonas = [], query = '', filtroPrecio = null) {
  const listaBase =
    filtroPrecio !== null && filtroPrecio !== undefined && filtroPrecio !== ''
      ? zonas.filter((z) => Number(z.precio) === Number(filtroPrecio))
      : zonas;

  const qNorm = normalizeSearchText(query);
  if (!qNorm) return ordenarZonasDelivery(listaBase);

  const tokens = qNorm.split(/\s+/).filter(Boolean);

  const scored = [];
  listaBase.forEach((z) => {
    const nombreNorm = normalizeSearchText(z.nombre);
    const aliasNorm = normalizeSearchText(z.alias || '');
    const combinado = `${nombreNorm} ${aliasNorm}`.trim();

    const cumpleTodos = tokens.every((tok) => combinado.includes(tok));
    if (!cumpleTodos) return;

    let score = 1;
    if (nombreNorm === qNorm) score = 100;
    else if (nombreNorm.startsWith(qNorm)) score = 80;
    else if (nombreNorm.includes(qNorm)) score = 60;
    else if (aliasNorm.includes(qNorm)) score = 40;
    else score = 20;

    scored.push({ zona: z, score });
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const pA = Number(a.zona.precio) || 0;
    const pB = Number(b.zona.precio) || 0;
    if (pA !== pB) return pA - pB;
    return String(a.zona.nombre || '').localeCompare(String(b.zona.nombre || ''), 'es');
  });

  return scored.map((s) => s.zona);
}

export function getTarifasDisponibles(zonas = []) {
  const set = new Set();
  zonas.forEach((z) => {
    const p = Number(z.precio);
    if (Number.isFinite(p) && p > 0) set.add(p);
  });
  return Array.from(set).sort((a, b) => a - b);
}

export function getColorBadgeTarifa(precio) {
  const p = Number(precio) || 0;
  if (p <= 2) return 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-800';
  if (p <= 3) return 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-900/40 dark:text-sky-300 dark:border-sky-800';
  if (p <= 4) return 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-900/40 dark:text-indigo-300 dark:border-indigo-800';
  if (p <= 5) return 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900/40 dark:text-purple-300 dark:border-purple-800';
  if (p <= 6) return 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-900/40 dark:text-fuchsia-300 dark:border-fuchsia-800';
  if (p <= 7) return 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800';
  return 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-900/40 dark:text-rose-300 dark:border-rose-800';
}
