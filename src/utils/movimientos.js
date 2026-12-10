import { normalizeSearchText } from './cotizacion.js';

export const MOVIMIENTOS_POR_PAGINA = 20;

export const MOTIVOS_SALIDA = [
  'Dañado / Roto',
  'Merma / Vencido',
  'Muestra / Uso Interno',
  'Ajuste de Inventario'
];

/**
 * Normaliza un nombre de almacén a 'envios' | 'recepcion'.
 */
export function normalizarAlmacen(val, fallback = 'envios') {
  if (!val) return fallback;
  const norm = normalizeSearchText(val);
  if (norm.includes('recep') || norm.includes('tienda')) return 'recepcion';
  if (norm.includes('envi') || norm.includes('despach')) return 'envios';
  return fallback;
}

export function etiquetaAlmacen(almacenKey) {
  return normalizarAlmacen(almacenKey) === 'recepcion' ? 'Recepción' : 'Envíos';
}

/**
 * Devuelve la semántica normalizada de cualquier movimiento (nuevo o histórico).
 */
export function getMetaMovimiento(mov) {
  const tipo = String(mov?.tipo || '').toUpperCase();
  const status = String(mov?.status || 'PENDIENTE').toUpperCase();
  const esCompletado = status === 'COMPLETADO' || status === 'APROBADO';
  const esIngreso = tipo === 'INGRESO';
  const esSalida = tipo === 'SALIDA';
  const esTransferencia = tipo === 'TRANSFERENCIA' || tipo.includes('TRASLADO');

  let origenKey = null;
  let destinoKey = null;
  let direccionTransferencia = null;

  if (esIngreso) {
    destinoKey = normalizarAlmacen(mov?.destino, 'envios');
  } else if (esSalida) {
    origenKey = normalizarAlmacen(mov?.origen, 'envios');
  } else if (esTransferencia) {
    origenKey = normalizarAlmacen(mov?.origen, 'envios');
    destinoKey = normalizarAlmacen(
      mov?.destino,
      origenKey === 'recepcion' ? 'envios' : 'recepcion'
    );
    direccionTransferencia =
      origenKey === 'recepcion' ? 'RECEPCION_A_ENVIOS' : 'ENVIOS_A_RECEPCION';
  }

  return {
    tipo,
    status,
    esCompletado,
    esIngreso,
    esSalida,
    esTransferencia,
    origenKey,
    destinoKey,
    direccionTransferencia
  };
}

/**
 * Calcula el impacto NETO que un movimiento YA aplicó sobre el inventario real
 * según su tipo, almacenes y estatus actual.
 * Retorna: { [itemKey]: { envios?: number, recepcion?: number } }
 */
export function calcularImpactoStockMovimiento(mov) {
  const impacto = {};
  if (!mov) return impacto;

  const itemsObj = mov.items || mov.carritoObj || {};
  const meta = getMetaMovimiento(mov);

  const agregar = (key, almacen, delta) => {
    if (!key || !almacen || !delta) return;
    if (!impacto[key]) impacto[key] = {};
    impacto[key][almacen] = (impacto[key][almacen] || 0) + delta;
  };

  Object.entries(itemsObj).forEach(([key, rawQty]) => {
    const qty = Number(rawQty) || 0;
    if (qty <= 0) return;

    if (meta.esIngreso) {
      if (meta.esCompletado) {
        agregar(key, meta.destinoKey, qty);
      }
    } else if (meta.esSalida) {
      if (meta.esCompletado) {
        agregar(key, meta.origenKey, -qty);
      }
    } else if (meta.esTransferencia) {
      // Al crear la transferencia siempre se descuenta del almacén origen
      agregar(key, meta.origenKey, -qty);
      // Al aprobar la llegada se suma al almacén destino
      if (meta.esCompletado) {
        agregar(key, meta.destinoKey, qty);
      }
    }
  });

  return impacto;
}

/**
 * Descompone un movimiento en eventos puntuales con timestamp para cálculos de Kardex/cierres.
 * La suma algebraica de los eventos (+ para ingreso/traslado_in, - para salida/traslado_out)
 * coincide exactamente con calcularImpactoStockMovimiento(mov).
 * Retorna: Array<{ ts: number, almacen: 'envios'|'recepcion', categoria: 'ingreso'|'salida'|'traslado_in'|'traslado_out', items: Record<string, number> }>
 */
export function obtenerEventosStockMovimiento(mov) {
  if (!mov) return [];
  const meta = getMetaMovimiento(mov);
  const itemsObj = mov.items || mov.carritoObj || {};
  const tsCreacion = Number(mov.fechaCreacion) || 0;
  const tsAprobacion = Number(mov.fechaAprobacion) || tsCreacion;
  const eventos = [];

  const limpiarItems = (obj) => {
    const res = {};
    Object.entries(obj || {}).forEach(([k, v]) => {
      const qty = Number(v) || 0;
      if (k && qty > 0) res[k] = qty;
    });
    return res;
  };

  const itemsLimpios = limpiarItems(itemsObj);
  if (Object.keys(itemsLimpios).length === 0) return eventos;

  if (meta.esIngreso) {
    if (!meta.esCompletado) return eventos;
    const entregasConItems = Array.isArray(mov.entregasFaltantes)
      ? mov.entregasFaltantes.filter((e) => e && e.items && Object.keys(e.items).length > 0)
      : [];

    if (entregasConItems.length > 0) {
      const sumaEntregas = {};
      entregasConItems.forEach((ent) => {
        Object.entries(ent.items || {}).forEach(([k, v]) => {
          const qty = Number(v) || 0;
          if (qty > 0) sumaEntregas[k] = (sumaEntregas[k] || 0) + qty;
        });
      });

      const consistente = Object.entries(sumaEntregas).every(
        ([k, sumQty]) => sumQty <= (itemsLimpios[k] || 0)
      );

      if (consistente) {
        const itemsIniciales = {};
        Object.entries(itemsLimpios).forEach(([k, qty]) => {
          const inicial = qty - (sumaEntregas[k] || 0);
          if (inicial > 0) itemsIniciales[k] = inicial;
        });
        if (Object.keys(itemsIniciales).length > 0) {
          eventos.push({
            ts: tsCreacion,
            almacen: meta.destinoKey,
            categoria: 'ingreso',
            items: itemsIniciales
          });
        }
        entregasConItems.forEach((ent) => {
          const entLimpios = limpiarItems(ent.items);
          if (Object.keys(entLimpios).length > 0) {
            eventos.push({
              ts: Number(ent.fecha) || tsCreacion,
              almacen: meta.destinoKey,
              categoria: 'ingreso',
              items: entLimpios
            });
          }
        });
        return eventos;
      }
    }

    eventos.push({
      ts: tsCreacion,
      almacen: meta.destinoKey,
      categoria: 'ingreso',
      items: itemsLimpios
    });
    return eventos;
  }

  if (meta.esSalida) {
    if (meta.esCompletado) {
      eventos.push({
        ts: tsAprobacion,
        almacen: meta.origenKey,
        categoria: 'salida',
        items: itemsLimpios
      });
    }
    return eventos;
  }

  if (meta.esTransferencia) {
    // Al crear el traspaso siempre se descuenta del almacén origen
    eventos.push({
      ts: tsCreacion,
      almacen: meta.origenKey,
      categoria: 'traslado_out',
      items: itemsLimpios
    });
    // Al aprobar/certificar la llegada se suma al almacén destino
    if (meta.esCompletado) {
      eventos.push({
        ts: tsAprobacion,
        almacen: meta.destinoKey,
        categoria: 'traslado_in',
        items: itemsLimpios
      });
    }
    return eventos;
  }

  return eventos;
}

/**
 * Calcula los deltas de stock necesarios al EDITAR un movimiento (impactoNuevo - impactoAnterior).
 * Funciona para Ingresos, Salidas (pendientes o completadas) y Traspasos bidireccionales (pendientes o completados).
 */
export function calcularDeltaEdicionMovimiento(movAnterior, movNuevo) {
  const impAnt = calcularImpactoStockMovimiento(movAnterior);
  const impNuevo = calcularImpactoStockMovimiento(movNuevo);
  const allKeys = new Set([...Object.keys(impAnt), ...Object.keys(impNuevo)]);
  const deltas = {};

  allKeys.forEach((key) => {
    const dEnvios = (impNuevo[key]?.envios || 0) - (impAnt[key]?.envios || 0);
    const dRecep = (impNuevo[key]?.recepcion || 0) - (impAnt[key]?.recepcion || 0);
    if (dEnvios !== 0 || dRecep !== 0) {
      deltas[key] = {};
      if (dEnvios !== 0) deltas[key].envios = dEnvios;
      if (dRecep !== 0) deltas[key].recepcion = dRecep;
    }
  });

  return deltas;
}

/**
 * Calcula los deltas de stock exactos para REVERTIR por completo un movimiento al eliminarlo.
 * Equivalente a -calcularImpactoStockMovimiento(mov).
 */
export function calcularReversionEliminarMovimiento(mov) {
  const imp = calcularImpactoStockMovimiento(mov);
  const reversion = {};

  Object.entries(imp).forEach(([key, almacenes]) => {
    const dEnvios = -(almacenes.envios || 0);
    const dRecep = -(almacenes.recepcion || 0);
    if (dEnvios !== 0 || dRecep !== 0) {
      reversion[key] = {};
      if (dEnvios !== 0) reversion[key].envios = dEnvios;
      if (dRecep !== 0) reversion[key].recepcion = dRecep;
    }
  });

  return reversion;
}

/**
 * Convierte un mapa de deltas ({ [key]: { envios, recepcion } }) en un payload listo para
 * Firestore setDoc / batch.set(..., { merge: true }) usando la función `increment`.
 */
export function construirUpdatesFirestoreStock(deltas, incrementFn) {
  const updates = {};
  Object.entries(deltas || {}).forEach(([key, almacenes]) => {
    const entry = {};
    if (almacenes.envios) entry.envios = incrementFn(almacenes.envios);
    if (almacenes.recepcion) entry.recepcion = incrementFn(almacenes.recepcion);
    if (Object.keys(entry).length > 0) {
      updates[key] = entry;
    }
  });
  return updates;
}

/**
 * Resume textualmente qué almacenes serán revertidos al borrar un movimiento.
 */
export function describirReversionStock(mov) {
  const meta = getMetaMovimiento(mov);
  if (meta.esIngreso && meta.esCompletado) {
    return `Se RESTARÁN las cantidades ingresadas del almacén de ${etiquetaAlmacen(meta.destinoKey)}.`;
  }
  if (meta.esSalida && !meta.esCompletado) {
    return 'Esta salida aún estaba pendiente, por lo que no había descontado inventario (solo se borrará el registro).';
  }
  if (meta.esSalida && meta.esCompletado) {
    return `Se DEVOLVERÁN las cantidades descontadas al almacén de ${etiquetaAlmacen(meta.origenKey)}.`;
  }
  if (meta.esTransferencia && !meta.esCompletado) {
    return `Se DEVOLVERÁN las cantidades al almacén de origen (${etiquetaAlmacen(meta.origenKey)}).`;
  }
  if (meta.esTransferencia && meta.esCompletado) {
    return `Se DEVOLVERÁN al origen (${etiquetaAlmacen(meta.origenKey)}) y se RESTARÁN del destino (${etiquetaAlmacen(meta.destinoKey)}).`;
  }
  return 'El inventario volverá a su estado anterior a esta operación.';
}

/**
 * Calcula los faltantes pendientes de un ingreso con factura.
 */
export function calcularFaltantesFactura(facturaDetalle = []) {
  if (!Array.isArray(facturaDetalle)) return [];
  return facturaDetalle
    .map((linea, idx) => {
      const facturada = Math.max(0, Math.floor(Number(linea.cantidadFacturada) || 0));
      const recibida = Math.max(0, Math.floor(Number(linea.cantidadRecibida) || 0));
      const faltante = Math.max(0, facturada - recibida);
      return {
        index: idx,
        descripcionFactura: linea.descripcionFactura || '',
        llaveCatalogo: linea.llaveCatalogo || '',
        cantidadFacturada: facturada,
        cantidadRecibida: recibida,
        faltante
      };
    })
    .filter((l) => l.faltante > 0 && l.llaveCatalogo);
}

/**
 * Aplana el catálogo de Bluher en una lista de opciones { key, nombre, presentacion, label }.
 */
export function aplanarCatalogo(catalogo = []) {
  const lista = [];
  if (!Array.isArray(catalogo)) return lista;
  catalogo.forEach((cat) => {
    (cat.productos || []).forEach((prod) => {
      (prod.presentaciones || []).forEach((pres) => {
        const key = `${prod.nombre}|${pres}`;
        lista.push({
          key,
          categoria: cat.categoria || '',
          nombre: prod.nombre,
          presentacion: pres,
          label: `${prod.nombre} - ${pres}`
        });
      });
    });
  });
  return lista;
}

function normalizarAbreviaturasProducto(texto = '') {
  return normalizeSearchText(texto)
    .replace(/\b1000\s*ml\b/g, 'litro 1 litro')
    .replace(/\b1\s*lt?s?\b/g, 'litro 1 litro')
    .replace(/\b500\s*ml\b/g, '1/2 litro medio litro')
    .replace(/\bmedio\s*litro\b/g, '1/2 litro')
    .replace(/\b3\.?78\s*l\b/g, 'galon')
    .replace(/\bgal\.?\b/g, 'galon')
    .replace(/\bchoc\.?\b/g, 'chocolate')
    .replace(/\bclas\.?\b/g, 'clasica clasico')
    .replace(/\bshamp\.?\b/g, 'shampoo')
    .replace(/\bcirug\.?\b/g, 'cirugia')
    .replace(/\balis\.?\b/g, 'alisado')
    .replace(/\bhidrat\.?\b/g, 'hidratacion')
    .replace(/\brepar\.?\b/g, 'reparacion')
    .replace(/\bnutr\.?\b/g, 'nutricion')
    .replace(/\bprof\.?\b/g, 'profesional')
    .replace(/\bantiresid\w*\b/g, 'anti-residuos anti residuos')
    .replace(/\bund\.?\b|\bunid\.?\b/g, 'unidad')
    .replace(/[^a-z0-9/\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Sugiere la mejor llave del catálogo para una descripción libre extraída de una factura.
 */
export function sugerirProductoCatalogo(descripcion = '', opcionesCatalogo = []) {
  if (!descripcion || !opcionesCatalogo.length) return '';

  // Coincidencia exacta directa
  const exact = opcionesCatalogo.find((o) => o.key === descripcion);
  if (exact) return exact.key;

  const descNorm = normalizarAbreviaturasProducto(descripcion);
  const tokensDesc = new Set(descNorm.split(' ').filter((t) => t.length >= 2 || t === '1'));
  if (tokensDesc.size === 0) return '';

  let mejorKey = '';
  let mejorScore = 0;

  opcionesCatalogo.forEach((op) => {
    const opNorm = normalizarAbreviaturasProducto(`${op.nombre} ${op.presentacion}`);
    const tokensOp = opNorm.split(' ').filter((t) => t.length >= 2 || t === '1');
    if (tokensOp.length === 0) return;

    let coincidencias = 0;
    tokensOp.forEach((tok) => {
      if (tokensDesc.has(tok) || descNorm.includes(tok)) {
        coincidencias += 1;
      }
    });

    const presNorm = normalizarAbreviaturasProducto(op.presentacion);
    const bonusPres = presNorm && descNorm.includes(presNorm) ? 0.5 : 0;
    const score = (coincidencias + bonusPres) / (tokensOp.length + 0.5);

    if (score > mejorScore) {
      mejorScore = score;
      mejorKey = op.key;
    }
  });

  return mejorScore >= 0.45 ? mejorKey : '';
}

/**
 * Envía la imagen o PDF de una factura del proveedor a WORKER_GEMINI_URL para interpretar
 * sus líneas y mapearlas al catálogo del sistema.
 */
export async function analizarFacturaConIA({ workerUrl, base64Data, mimeType, catalogo = [] }) {
  if (!workerUrl) {
    throw new Error('La URL del Worker de Gemini no está configurada.');
  }
  const opciones = aplanarCatalogo(catalogo);
  const llavesValidas = opciones.map((o) => o.key).join(', ');

  const prompt = `Analiza esta factura o nota de entrega de proveedor y extrae TODOS los productos en JSON.
REGLAS ESTRICTAS:
1. Extrae numeroFactura (si aparece), proveedor (si aparece) y fechaFactura (si aparece).
2. En "items", incluye CADA línea de producto de la factura con:
   - "descripcionFactura": el texto/nombre exacto tal como aparece en la factura.
   - "cantidadFacturada": número entero de unidades facturadas en esa línea.
   - "llaveSugerida": elige la mejor coincidencia EXACTA de esta lista de catálogo del sistema: [${llavesValidas}]. Ten en cuenta abreviaturas comunes (ej: 1000ml/1L = Litro o 1 Litro, 500ml = 1/2 Litro, Choc = Chocolate, Gal = Galón). Si no estás seguro de qué producto es, deja "llaveSugerida" como cadena vacía "".
3. Ignora subtotales, IVA, totales monetarios, fletes o líneas que no sean productos físicos.`;

  const res = await fetch(workerUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: mimeType || 'image/jpeg',
                data: base64Data
              }
            }
          ]
        }
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            numeroFactura: { type: 'STRING' },
            proveedor: { type: 'STRING' },
            fechaFactura: { type: 'STRING' },
            items: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  descripcionFactura: { type: 'STRING' },
                  cantidadFacturada: { type: 'INTEGER' },
                  llaveSugerida: { type: 'STRING' }
                }
              }
            }
          }
        }
      }
    })
  });

  if (!res.ok) {
    throw new Error(`El servicio de IA respondió con estado ${res.status}`);
  }

  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('La IA no devolvió datos legibles de la factura.');
  }

  const parsed = JSON.parse(rawText);
  const validKeysSet = new Set(opciones.map((o) => o.key));

  const lineasMapeadas = (Array.isArray(parsed.items) ? parsed.items : [])
    .filter((it) => (Number(it.cantidadFacturada) || 0) > 0)
    .map((it, idx) => {
      const cant = Math.max(1, Math.floor(Number(it.cantidadFacturada) || 0));
      let llave = String(it.llaveSugerida || '').trim();
      if (!validKeysSet.has(llave)) {
        llave = sugerirProductoCatalogo(it.descripcionFactura || llave, opciones);
      }
      return {
        idLinea: `fac_${Date.now()}_${idx}`,
        descripcionFactura: String(it.descripcionFactura || '').trim(),
        llaveCatalogo: llave,
        cantidadFacturada: cant,
        cantidadRecibida: cant
      };
    });

  return {
    numeroFactura: String(parsed.numeroFactura || '').trim(),
    proveedor: String(parsed.proveedor || '').trim(),
    fechaFactura: String(parsed.fechaFactura || '').trim(),
    lineas: lineasMapeadas
  };
}
