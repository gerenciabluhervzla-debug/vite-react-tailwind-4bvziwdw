import {
    collection,
    getDocs,
    query,
    where,
    orderBy,
    limit,
    startAfter
  } from 'firebase/firestore';
  import { normalizeSearchText } from './cotizacion.js';
  
  export function limpiarCampoContacto(val, placeholders = ['S/N', 'No especificada', 'Sin Nombre']) {
    const str = val ? String(val).trim() : '';
    if (!str) return '';
    const norm = str.toLowerCase();
    if (placeholders.some((p) => p.toLowerCase() === norm)) return '';
    return str;
  }
  
  export function normalizarTelefonoBusqueda(str = '') {
    return String(str).replace(/\D/g, '');
  }
  
  /**
   * Agrupa pedidos válidos en perfiles únicos de clientes CRM.
   * Preserva la dirección, cédula, teléfono, courier y tipoDespacho más recientes y válidos.
   */
  export function agruparClientesDesdePedidos(pedidos = []) {
    const map = {};
    if (!Array.isArray(pedidos)) return [];
  
    pedidos.forEach((p) => {
      try {
        if (
          !p ||
          p.status === 'Anulado' ||
          p.status === 'Rechazado' ||
          p.status === 'Pendiente' ||
          p.esPublico
        ) {
          return;
        }
  
        const tlf = p.clienteTelefono ? String(p.clienteTelefono).trim() : '';
        const ci = p.clienteCedula ? String(p.clienteCedula).trim() : '';
        const nom = p.clienteNombre ? String(p.clienteNombre).trim() : 'Sin Nombre';
  
        const key = tlf || ci || nom;
        if (!key) return;
  
        const dirLimpia = limpiarCampoContacto(p.direccion, ['No especificada']);
        const ciLimpia = limpiarCampoContacto(ci, ['S/N']);
        const tlfLimpio = limpiarCampoContacto(tlf, ['S/N']);
        const fechaPedido = p.fechaCreacion || 0;
  
        if (!map[key]) {
          map[key] = {
            keyOriginal: key,
            nombre: nom,
            cedula: ciLimpia || 'S/N',
            telefono: tlfLimpio || 'S/N',
            direccion: dirLimpia || 'No especificada',
            courier: p.courier ? String(p.courier).trim() : '',
            tipoDespacho: p.tipoDespacho || 'Nacional',
            primeraCompra: fechaPedido,
            ultimaCompra: fechaPedido,
            totalCompras: 0,
            totalGastado: 0,
            historialProductos: {},
            asesoras: new Set()
          };
        } else {
          if (fechaPedido > 0 && (map[key].primeraCompra === 0 || fechaPedido < map[key].primeraCompra)) {
            map[key].primeraCompra = fechaPedido;
          }
          if (fechaPedido >= map[key].ultimaCompra) {
            map[key].ultimaCompra = fechaPedido;
            if (dirLimpia) map[key].direccion = dirLimpia;
            if (nom !== 'Sin Nombre') map[key].nombre = nom;
            if (ciLimpia) map[key].cedula = ciLimpia;
            if (tlfLimpio) map[key].telefono = tlfLimpio;
            if (p.courier) map[key].courier = String(p.courier).trim();
            if (p.tipoDespacho) map[key].tipoDespacho = p.tipoDespacho;
          } else {
            // Completar datos faltantes si el pedido más reciente no los tenía
            if (map[key].direccion === 'No especificada' && dirLimpia) map[key].direccion = dirLimpia;
            if (map[key].cedula === 'S/N' && ciLimpia) map[key].cedula = ciLimpia;
            if (map[key].telefono === 'S/N' && tlfLimpio) map[key].telefono = tlfLimpio;
            if (!map[key].courier && p.courier) map[key].courier = String(p.courier).trim();
          }
        }
  
        map[key].totalCompras += 1;
        map[key].totalGastado += Number(p.montoUsd) || 0;
        if (p.asesora) map[key].asesoras.add(String(p.asesora));
  
        if (p.carritoObj && typeof p.carritoObj === 'object') {
          Object.entries(p.carritoObj).forEach(([prodKey, qty]) => {
            const safeKey = String(prodKey);
            if (!map[key].historialProductos[safeKey]) map[key].historialProductos[safeKey] = 0;
            map[key].historialProductos[safeKey] += Number(qty) || 0;
          });
        }
      } catch (errorInt) {
        console.warn('Se omitió un pedido corrupto en el cálculo del CRM:', errorInt);
      }
    });
  
    return Object.values(map).map((c) => {
      let favProd = 'Ninguno';
      let maxQty = 0;
      Object.entries(c.historialProductos).forEach(([prodKey, qty]) => {
        if (qty > maxQty) {
          maxQty = qty;
          favProd = String(prodKey).replace('|', ' ');
        }
      });
      return {
        ...c,
        productoFavorito: favProd,
        asesorasList: Array.from(c.asesoras).join(', ')
      };
    });
  }
  
  /**
   * Filtra una lista de clientes CRM por nombre, cédula, teléfono o dirección (insensible a acentos/mayúsculas).
   */
  export function filtrarClientesLocal(clientes = [], termino = '') {
    const norm = normalizeSearchText(termino);
    if (!norm) return clientes;
    const digitos = normalizarTelefonoBusqueda(termino);
  
    return clientes.filter((c) => {
      const nomNorm = normalizeSearchText(c.nombre || '');
      const ciNorm = normalizeSearchText(c.cedula || '');
      const tlfNorm = normalizeSearchText(c.telefono || '');
      const dirNorm = normalizeSearchText(c.direccion || '');
  
      if (nomNorm.includes(norm) || ciNorm.includes(norm) || tlfNorm.includes(norm) || dirNorm.includes(norm)) {
        return true;
      }
      if (digitos.length >= 4) {
        const tlfDig = normalizarTelefonoBusqueda(c.telefono || '');
        const ciDig = normalizarTelefonoBusqueda(c.cedula || '');
        if (tlfDig.includes(digitos) || ciDig.includes(digitos)) return true;
      }
      return false;
    });
  }
  
  function pedidoCoincideTermino(p, termino) {
    if (!p || p.status === 'Anulado' || p.status === 'Rechazado' || p.status === 'Pendiente' || p.esPublico) {
      return false;
    }
    const norm = normalizeSearchText(termino);
    const digitos = normalizarTelefonoBusqueda(termino);
    const nom = normalizeSearchText(p.clienteNombre || '');
    const ci = normalizeSearchText(p.clienteCedula || '');
    const tlf = normalizeSearchText(p.clienteTelefono || '');
  
    if (nom.includes(norm) || ci.includes(norm) || tlf.includes(norm)) return true;
    if (digitos.length >= 4) {
      if (
        normalizarTelefonoBusqueda(p.clienteTelefono || '').includes(digitos) ||
        normalizarTelefonoBusqueda(p.clienteCedula || '').includes(digitos)
      ) {
        return true;
      }
    }
    return false;
  }
  
  function buildCapitalizationVariants(raw) {
    const clean = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!clean) return [];
    const titleCase = clean
      .split(' ')
      .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''))
      .join(' ');
    const firstCap = clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
    const upper = clean.toUpperCase();
    const lower = clean.toLowerCase();
    return Array.from(new Set([clean, titleCase, firstCap, upper, lower])).filter(Boolean);
  }
  
  /**
   * Búsqueda dirigida en Firebase por cliente (sin descargar toda la base de datos).
   * Fase 1: Consultas indexadas de prefijo (single-field, sin índices compuestos) sobre
   *         clienteTelefono, clienteCedula y clienteNombre (~5-30 lecturas).
   * Fase 2 (solo si Fase 1 no encontró nada o si el usuario pide búsqueda amplia por apellido/acentos):
   *         Escaneo acotado en lotes hacia atrás usando cursor, deteniéndose apenas encuentra resultados.
   */
  export async function buscarPedidosClienteEnFirebase({
    db,
    appId,
    termino,
    modoAmplio = false,
    cursorAnterior = null,
    fechaCorteMs = null
  }) {
    const clean = String(termino || '').trim();
    if (!db || !appId || clean.length < 2) {
      return { pedidos: [], lecturasEstimadas: 0, hayMasHistorial: false, ultimoDoc: null, usoFallback: false };
    }
  
    const pedidosRef = collection(db, 'artifacts', appId, 'public', 'data', 'pedidos');
    const encontradosMap = new Map();
    let lecturasEstimadas = 0;
  
    const agregarSnap = (snap, filtrarManual = false) => {
      lecturasEstimadas += snap.docs.length;
      snap.docs.forEach((docSnap) => {
        const item = { id: docSnap.id, ...docSnap.data() };
        if (!filtrarManual || pedidoCoincideTermino(item, clean)) {
          if (item.status !== 'Anulado' && item.status !== 'Rechazado' && item.status !== 'Pendiente' && !item.esPublico) {
            encontradosMap.set(item.id, item);
          }
        }
      });
    };
  
    // FASE 1: Consultas dirigidas por prefijo (solo si no estamos paginando modoAmplio)
    if (!modoAmplio && !cursorAnterior) {
      const digitos = normalizarTelefonoBusqueda(clean);
      const tieneLetras = /[a-zA-ZáéíóúÁÉÍÓÚñÑ]/.test(clean);
      const promesas = [];
  
      // Prefijos de teléfono / cédula cuando contiene dígitos
      if (digitos.length >= 4) {
        const telVariants = Array.from(
          new Set([
            digitos,
            digitos.startsWith('0') ? digitos.slice(1) : `0${digitos}`,
            clean
          ])
        ).slice(0, 3);
  
        telVariants.forEach((pref) => {
          promesas.push(
            getDocs(
              query(
                pedidosRef,
                where('clienteTelefono', '>=', pref),
                where('clienteTelefono', '<=', `${pref}\uf8ff`),
                limit(25)
              )
            ).then((snap) => agregarSnap(snap, false))
          );
        });
  
        const ciVariants = Array.from(
          new Set([clean.toUpperCase(), digitos, `V-${digitos}`, `V${digitos}`, `E-${digitos}`])
        ).slice(0, 4);
  
        ciVariants.forEach((pref) => {
          promesas.push(
            getDocs(
              query(
                pedidosRef,
                where('clienteCedula', '>=', pref),
                where('clienteCedula', '<=', `${pref}\uf8ff`),
                limit(25)
              )
            ).then((snap) => agregarSnap(snap, false))
          );
        });
      }
  
      // Prefijos de nombre con variantes de capitalización
      if (tieneLetras) {
        const nameVariants = buildCapitalizationVariants(clean).slice(0, 4);
        nameVariants.forEach((pref) => {
          promesas.push(
            getDocs(
              query(
                pedidosRef,
                where('clienteNombre', '>=', pref),
                where('clienteNombre', '<=', `${pref}\uf8ff`),
                limit(30)
              )
            ).then((snap) => agregarSnap(snap, false))
          );
        });
      }
  
      if (promesas.length > 0) {
        await Promise.allSettled(promesas);
      }
  
      // Si la consulta dirigida ya encontró clientes, devolvemos inmediatamente con mínimo consumo
      if (encontradosMap.size > 0) {
        return {
          pedidos: Array.from(encontradosMap.values()),
          lecturasEstimadas,
          hayMasHistorial: true, // El usuario aún puede ampliar si busca un apellido/variante
          ultimoDoc: null,
          usoFallback: false
        };
      }
    }
  
    // FASE 2: Búsqueda acotada por historial antiguo (apellidos, acentos o texto intermedio)
    const BATCH_SIZE = 400;
    const MAX_BATCHES = 2; // Máximo 800 docs antiguos por clic para proteger la cuota gratuita
    let lastDoc = cursorAnterior;
    let hayMasHistorial = false;
  
    for (let b = 0; b < MAX_BATCHES; b++) {
      const constraints = [];
      if (fechaCorteMs && !lastDoc) {
        constraints.push(where('fechaCreacion', '<', fechaCorteMs));
      }
      constraints.push(orderBy('fechaCreacion', 'desc'));
      if (lastDoc) constraints.push(startAfter(lastDoc));
      constraints.push(limit(BATCH_SIZE));
  
      const snap = await getDocs(query(pedidosRef, ...constraints));
      agregarSnap(snap, true);
  
      if (snap.docs.length < BATCH_SIZE) {
        hayMasHistorial = false;
        lastDoc = snap.docs[snap.docs.length - 1] || lastDoc;
        break;
      }
  
      lastDoc = snap.docs[snap.docs.length - 1];
      hayMasHistorial = true;
  
      // Detener apenas encontremos coincidencias
      if (encontradosMap.size > 0) break;
    }
  
    return {
      pedidos: Array.from(encontradosMap.values()),
      lecturasEstimadas,
      hayMasHistorial,
      ultimoDoc: lastDoc,
      usoFallback: true
    };
  }
  