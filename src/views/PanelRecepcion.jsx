import React, { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { Store, Bike, Package, Printer, Camera, CheckCircle, Search, Loader2, ClipboardCheck, ShieldCheck, CheckSquare, Save, FileSpreadsheet, Download, FileOutput, AlertTriangle, MessageSquare, Eye, X, Plus, ArrowUpDown } from 'lucide-react';
import { updateDoc, doc, addDoc, collection, getDocs, query, orderBy, limit, onSnapshot, setDoc, deleteField } from 'firebase/firestore';
import { URL_GOOGLE_SCRIPT } from '../config/firebase';
import {
  compressImage,
  obtenerFotosProductosPedido,
  agregarFotoProductoLista,
  eliminarFotoProductoLista
} from '../utils/image';
import { BRAND_LOGO, ROLES } from '../config/constants';
import { obtenerEventosStockMovimiento } from '../utils/movimientos';
import {
  normalizarTipoDespacho,
  calcularNumeracionDiaria,
  ddmmyyyyToIso
} from '../utils/numeracion';

const ModalOrdenarEntregas = lazy(() => import('../components/modals/ModalOrdenarEntregas'));

export default function PanelRecepcion({ pedidos, catalogo = [], stock = {}, movimientosCompartidos, perfil, db, appId, loggear, dialogs }) {
  const getHoyISO = () => {
    const d = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Caracas"}));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const esAuditor = [ROLES.AUDITORIA, ROLES.ADMIN].includes(perfil?.role);
  const puedeReordenar = [ROLES.ADMIN, ROLES.ADMINISTRACION].includes(perfil?.role);

  const [busqueda, setBusqueda] = useState('');
  const [fechaFiltro, setFechaFiltro] = useState(getHoyISO());
  const [tipoFiltro, setTipoFiltro] = useState('Todos');
  const [subiendoFotoId, setSubiendoFotoId] = useState(null);
  const [vista, setVista] = useState('pendientes'); 
  const [previewImage, setPreviewImage] = useState(null);
  const [modalSinFoto, setModalSinFoto] = useState(null); // { pedido, motivo, guardando }
  const [modalOrdenEntregas, setModalOrdenEntregas] = useState(null); // { tipo, fechaIso, pedidoId }
  
  // Estados para Auditoría y Conteo Físico
  const [cierresGuardados, setCierresGuardados] = useState([]);
  const [cargandoCierres, setCargandoCierres] = useState(false);
  const [conteoActivo, setConteoActivo] = useState(false);
  const [conteoFisico, setConteoFisico] = useState({});
  const [notasConteo, setNotasConteo] = useState({});
  const [movimientosLocales, setMovimientosLocales] = useState([]);
  const movimientos = movimientosCompartidos !== undefined ? movimientosCompartidos : movimientosLocales;
  
  // Selector de fecha para el cierre de inventario retroactivo
  const [fechaCierreElegida, setFechaCierreElegida] = useState(getHoyISO());

  // FUNCIÓN PARA GENERAR URL DIRECTA DE IMAGEN DESDE DRIVE
  const getDirectUrl = (url) => {
    if (!url) return null;
    let id = null;
    if (url.includes('/d/')) {
      const match = url.match(/\/d\/(.+?)\//);
      if (match && match[1]) id = match[1];
    } else if (url.includes('id=')) {
      const match = url.match(/[?&]id=([^&]+)/);
      if (match && match[1]) id = match[1];
    }
    if (id) {
      return `https://drive.google.com/thumbnail?id=${id}&sz=w1000`;
    }
    return url;
  };

  // Reutiliza movimientosCompartidos desde App.jsx; solo abre listener acotado si no viene inyectado
  useEffect(() => {
    if (movimientosCompartidos !== undefined) return;
    const qMovs = query(
      collection(db, 'artifacts', appId, 'public', 'data', 'movimientos'),
      orderBy('fechaCreacion', 'desc'),
      limit(250)
    );
    const unsubMovs = onSnapshot(qMovs, (snap) => setMovimientosLocales(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
    return () => unsubMovs();
  }, [db, appId, movimientosCompartidos === undefined]);

  // =========================================================================
  // KARDEX PARAMETRIZADO — CORREGIDO
  // - Usa fechaValidacion (momento real del descuento) en vez de fechaDespacho
  // - Para días pasados, calcula movimientos posteriores para derivar
  //   inicioDia y sistemaDia (stock al cierre de ese día)
  // =========================================================================
  const kardexDelDia = useMemo(() => {
    const aggr = {};
    const allKeys = [];
    catalogo.forEach(c => c.productos.forEach(p => p.presentaciones.forEach(pres => {
      const key = `${p.nombre}|${pres}`;
      allKeys.push(key);
      aggr[key] = { ventas: 0, ingresos: 0, salidas: 0, ventasAfter: 0, ingresosAfter: 0, salidasAfter: 0, inicioDia: 0, sistemaDia: 0 };
    })));

    if (allKeys.length === 0) return aggr;

    // Calcular "hoy" en zona horaria de Caracas dentro del memo para evitar dependencias rotas
    const dHoy = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Caracas"}));
    const hoyISO = `${dHoy.getFullYear()}-${String(dHoy.getMonth() + 1).padStart(2, '0')}-${String(dHoy.getDate()).padStart(2, '0')}`;

    const [year, month, day] = fechaCierreElegida.split('-');
    const tDate = new Date(year, month - 1, day);
    const todayStr = `${String(tDate.getDate()).padStart(2, '0')}/${String(tDate.getMonth() + 1).padStart(2, '0')}/${tDate.getFullYear()}`;
    const startOfDay = tDate.getTime();
    const endOfDay = startOfDay + 86400000;
    
    const esCierreHoy = fechaCierreElegida === hoyISO;

    // Helper: verifica si una fecha DD/MM/YYYY es estrictamente posterior al día elegido
    const esFechaPosterior = (fechaStr) => {
      if (!fechaStr || !fechaStr.includes('/')) return false;
      const partes = fechaStr.split('/');
      if (partes.length !== 3 || !partes[0] || !partes[1] || !partes[2]) return false;
      const iso = `${partes[2]}-${partes[1]}-${partes[0]}`;
      return iso > fechaCierreElegida;
    };

    // 1. VENTAS: usa fechaValidacion (cuando Admin realmente descontó el stock)
    pedidos.forEach(p => {
      if (['Validado', 'Despachado'].includes(p.status) && ['Tienda', 'Delivery'].includes(p.tipoDespacho)) {
        const fechaAfectacion = p.fechaValidacion || p.fechaDespacho;
        if (!fechaAfectacion) return;
        
        const carritoTotal = { ...(p.carritoObj || {}) };
        if (p.carritoObsequiosObj) {
          Object.entries(p.carritoObsequiosObj).forEach(([k, qty]) => {
            carritoTotal[k] = (carritoTotal[k] || 0) + qty;
          });
        }

        if (fechaAfectacion === todayStr) {
          // Venta que afectó el día seleccionado
          Object.entries(carritoTotal).forEach(([k, qty]) => {
            if (aggr[k]) aggr[k].ventas += qty;
          });
        } else if (!esCierreHoy && esFechaPosterior(fechaAfectacion)) {
          // Venta posterior al día elegido (necesaria para revertir y obtener inicioDia)
          Object.entries(carritoTotal).forEach(([k, qty]) => {
            if (aggr[k]) aggr[k].ventasAfter += qty;
          });
        }
      }
    });

    // 2. MOVIMIENTOS (Transferencias bidireccionales, Ingresos, Salidas) por ventana de tiempo
    movimientos.forEach(m => {
      obtenerEventosStockMovimiento(m).forEach(ev => {
        if (ev.almacen !== 'recepcion') return;

        if (ev.ts >= startOfDay && ev.ts < endOfDay) {
          // Movimiento DEL día seleccionado
          Object.entries(ev.items).forEach(([k, qty]) => {
            if (!aggr[k]) return;
            if (ev.categoria === 'ingreso' || ev.categoria === 'traslado_in') aggr[k].ingresos += qty;
            else if (ev.categoria === 'traslado_out' || ev.categoria === 'salida') aggr[k].salidas += qty;
          });
        } else if (!esCierreHoy && ev.ts >= endOfDay) {
          // Movimiento POSTERIOR al día seleccionado
          Object.entries(ev.items).forEach(([k, qty]) => {
            if (!aggr[k]) return;
            if (ev.categoria === 'ingreso' || ev.categoria === 'traslado_in') aggr[k].ingresosAfter += qty;
            else if (ev.categoria === 'traslado_out' || ev.categoria === 'salida') aggr[k].salidasAfter += qty;
          });
        }
      });
    });

    // 3. CALCULAR inicioDia y sistemaDia para cada producto
    allKeys.forEach(key => {
      const kData = aggr[key];
      const stockActual = typeof stock[key] === 'object' ? (stock[key].recepcion || stock[key].tienda || 0) : 0;
      
      if (esCierreHoy) {
        // Cierre de hoy: se reverse-calcula desde el stock actual (no hay movimientos "after")
        kData.inicioDia = stockActual + kData.ventas + kData.salidas - kData.ingresos;
        kData.sistemaDia = stockActual;
      } else {
        // Cierre de día pasado:
        // inicioDia = stockActual - ingresos_dia + ventas_dia + salidas_dia - ingresos_after + ventas_after + salidas_after
        kData.inicioDia = stockActual - kData.ingresos + kData.ventas + kData.salidas - kData.ingresosAfter + kData.ventasAfter + kData.salidasAfter;
        // sistemaDia (stock al cierre de ese día) = stockActual - ingresos_after + ventas_after + salidas_after
        kData.sistemaDia = stockActual - kData.ingresosAfter + kData.ventasAfter + kData.salidasAfter;
      }
    });

    return aggr;
  }, [pedidos, movimientos, catalogo, stock, fechaCierreElegida]);

  // Indicador si el cierre elegido es de un día pasado
  const esCierreRetroactivo = useMemo(() => {
    const dHoy = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Caracas"}));
    const hoyISO = `${dHoy.getFullYear()}-${String(dHoy.getMonth() + 1).padStart(2, '0')}-${String(dHoy.getDate()).padStart(2, '0')}`;
    return fechaCierreElegida < hoyISO;
  }, [fechaCierreElegida]);

  const pedidosRecepcionBase = useMemo(() => {
     return pedidos.filter(p => 
        ['Tienda', 'Delivery'].includes(normalizarTipoDespacho(p.tipoDespacho)) && !p.esPublico && !p.esAbono && !['Anulado', 'Rechazado', 'Pendiente'].includes(p.status)
     );
  }, [pedidos]);

  const numeracionDiaria = useMemo(() => {
    return calcularNumeracionDiaria(pedidosRecepcionBase, {
      soloTipos: ['Tienda', 'Delivery'],
      incluirPendientes: false
    });
  }, [pedidosRecepcionBase]);

  const listado = useMemo(() => {
     let filtrados = pedidosRecepcionBase;
     if (vista === 'pendientes') filtrados = filtrados.filter(p => p.status === 'Validado');
     if (vista === 'retiros') filtrados = filtrados.filter(p => p.status === 'Validado' && normalizarTipoDespacho(p.tipoDespacho) === 'Tienda');
     if (vista === 'entregados') filtrados = filtrados.filter(p => p.status === 'Despachado');

     if (fechaFiltro) {
        const [year, month, day] = fechaFiltro.split('-');
        filtrados = filtrados.filter(p => p.fechaDespacho === `${day}/${month}/${year}`);
     }
     
     if (tipoFiltro !== 'Todos') filtrados = filtrados.filter(p => normalizarTipoDespacho(p.tipoDespacho) === tipoFiltro);
     if (busqueda.trim()) {
        const b = busqueda.toLowerCase();
        filtrados = filtrados.filter(p => String(p.clienteNombre || '').toLowerCase().includes(b) || String(p.retiroNombre || '').toLowerCase().includes(b));
     }
     if (fechaFiltro) {
        return [...filtrados].sort((a, b) => {
          const numA = numeracionDiaria[a.id] ?? 999999;
          const numB = numeracionDiaria[b.id] ?? 999999;
          if (numA !== numB) return numA - numB;
          return (a.fechaCreacion || 0) - (b.fechaCreacion || 0);
        });
     }
     return [...filtrados].sort((a, b) => (b.fechaCreacion || 0) - (a.fechaCreacion || 0));
  }, [pedidosRecepcionBase, vista, busqueda, fechaFiltro, tipoFiltro, numeracionDiaria]);

  const imprimirEtiqueta = (p) => {
    const printWindow = window.open('', '_blank');
    if(!printWindow) return dialogs.alert("Permite las ventanas emergentes para imprimir.");
    const isDelivery = p.tipoDespacho === 'Delivery';
    const html = `<html><head><title>Etiqueta</title><style>body{font-family:Arial;padding:20px;width:350px;margin:auto;border:2px dashed #000;}h2{text-align:center;text-transform:uppercase;border-bottom:2px solid #000;padding-bottom:10px;}.box{background:#f0f0f0;padding:10px;text-align:center;margin:15px 0;}.products{font-size:12px;margin-top:15px;white-space:pre-wrap;border-top:1px dotted #000;padding-top:10px;}</style></head><body><h2>BLUHER - ${p.tipoDespacho} N°${numeracionDiaria[p.id] || '-'}</h2><div><strong>Cliente:</strong> ${p.clienteNombre}</div><div><strong>Tlf:</strong> ${p.clienteTelefono}</div>${isDelivery?`<div class="box"><strong>DELIVERY</strong><br/>${p.deliveryFecha} - ${p.deliveryHora}</div><div><strong>Dirección:</strong> ${p.direccion}</div>`:`<div class="box"><strong>RETIRO TIENDA</strong><br/>Retira: ${p.retiroNombre}</div>`} <div class="products"><strong>CONTENIDO:</strong><br/>${typeof p.productos === 'string' ? p.productos : JSON.stringify(p.productos)}</div></body></html>`;
    printWindow.document.write(html);
    printWindow.document.close();
    setTimeout(() => printWindow.print(), 500);
  };

  const subirFotoEntrega = async (e, pedido) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !URL_GOOGLE_SCRIPT) return;
    setSubiendoFotoId(pedido.id);
    try {
      const fotosActuales = obtenerFotosProductosPedido(pedido);
      const sufijo = fotosActuales.length > 0 ? `_${fotosActuales.length + 1}` : '';
      const base64Data = await compressImage(file, 800, 0.7);
      const response = await fetch(URL_GOOGLE_SCRIPT, {
        method: 'POST',
        body: JSON.stringify({
          tokenSecreto: import.meta.env.VITE_UPLOAD_TOKEN || "BLUHER_SECURE_TOKEN_2026",
          fileName: `Recepcion_${pedido.id}${sufijo}.jpg`,
          mimeType: 'image/jpeg',
          data: base64Data
        })
      });
      const result = await response.json();
      if (result.url) {
        const { fotosProductos, linkFotoProductos } = agregarFotoProductoLista(fotosActuales, result.url);
        await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), {
          linkFotoProductos,
          fotosProductos
        });
        loggear('FOTO_ENTREGA_RECEPCION', `Recepción agregó foto #${fotosProductos.length} para ${pedido.clienteNombre}`);
      }
    } catch(err) { console.error(err); } finally { setSubiendoFotoId(null); }
  };

  const eliminarFotoEntrega = (pedido, idx) => {
    const fotosActuales = obtenerFotosProductosPedido(pedido);
    dialogs.confirm(
      `¿Deseas quitar la foto #${idx + 1} del paquete de ${pedido.clienteNombre}?`,
      async () => {
        try {
          const { fotosProductos, linkFotoProductos } = eliminarFotoProductoLista(fotosActuales, idx);
          await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), {
            fotosProductos,
            linkFotoProductos
          });
          loggear('FOTO_ENTREGA_ELIMINADA', `Recepción quitó foto #${idx + 1} del paquete de ${pedido.clienteNombre}`);
        } catch (err) {
          console.error(err);
        }
      },
      'Quitar Foto'
    );
  };

  const marcarComoEntregado = async (pedido) => {
    const fotosPaquete = obtenerFotosProductosPedido(pedido);
    if (fotosPaquete.length === 0) return dialogs.alert("Toma la foto del paquete primero, o usa la opción de cerrar sin foto dejando el motivo.", "Foto Requerida");
    dialogs.confirm(`¿Confirmas que este paquete ha sido entregado?`, async () => {
       try { await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), { status: 'Despachado', fechaEntregaFisica: Date.now(), entregadoPor: perfil?.nombre || 'Recepción' });
       loggear('PAQUETE_ENTREGADO', `Recepción procesó la entrega de: ${pedido.clienteNombre}`);
       } catch(e) { console.error(e); }
    });
  };

  const abrirModalEntregaSinFoto = (pedido) => {
    setModalSinFoto({
      pedido,
      motivo: '',
      guardando: false
    });
  };

  const confirmarEntregaSinFoto = async () => {
    if (!modalSinFoto || modalSinFoto.guardando) return;
    const motivoLimpio = (modalSinFoto.motivo || '').trim();
    if (motivoLimpio.length < 5) {
      return dialogs.alert('Debes escribir un mensaje explicando por qué se cierra la entrega sin foto (mínimo 5 caracteres).', 'Motivo Obligatorio');
    }

    setModalSinFoto(prev => (prev ? { ...prev, guardando: true } : prev));
    try {
      const pedido = modalSinFoto.pedido;
      const autorNombre = perfil?.nombre || 'Recepción';
      const notasExistentes = Array.isArray(pedido.notasAuditoria) ? pedido.notasAuditoria : [];
      await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), {
        status: 'Despachado',
        fechaEntregaFisica: Date.now(),
        entregadoSinFoto: true,
        motivoSinFoto: motivoLimpio,
        entregadoPor: autorNombre,
        notasAuditoria: [
          ...notasExistentes,
          {
            fecha: Date.now(),
            texto: `ENTREGA SIN FOTO (Recepción): ${motivoLimpio}`,
            autor: autorNombre
          }
        ]
      });
      loggear('PAQUETE_ENTREGADO_SIN_FOTO', `Recepción cerró entrega sin foto de ${pedido.clienteNombre}. Motivo: ${motivoLimpio}`);
      setModalSinFoto(null);
    } catch (e) {
      console.error(e);
      dialogs.alert('Error al registrar la entrega sin foto.', 'Error');
      setModalSinFoto(prev => (prev ? { ...prev, guardando: false } : prev));
    }
  };

  const devolverAPorEntregar = async (pedido) => {
    dialogs.confirm(`¿Deseas devolver el pedido de ${pedido.clienteNombre} al estado "Validado" (Pendiente de entrega) para poder corregirlo?`, async () => {
      try {
        await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), {
          status: 'Validado',
          fechaEntregaFisica: deleteField(),
          entregadoSinFoto: deleteField(),
          motivoSinFoto: deleteField(),
          entregadoPor: deleteField()
        });
        loggear('ENTREGA_REVERTIDA_RECEPCION', `Recepción devolvió a Validado el pedido de: ${pedido.clienteNombre}`);
      } catch (e) { console.error(e); }
    }, "Corregir Entrega");
  };

  const cargarCierres = async () => {
    setCargandoCierres(true);
    try {
        const q = query(collection(db, 'artifacts', appId, 'public', 'data', 'cierres_recepcion'), orderBy('timestamp', 'desc'), limit(90));
        const snap = await getDocs(q);
        setCierresGuardados(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (e) { console.error("Error cargando cierres:", e); } 
    finally { setCargandoCierres(false); }
  };

  useEffect(() => {
    if (vista === 'auditoria') cargarCierres();
  }, [vista, db, appId]);

  const iniciarConteo = () => {
    const dHoy = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Caracas"}));
    const hoyISO = `${dHoy.getFullYear()}-${String(dHoy.getMonth() + 1).padStart(2, '0')}-${String(dHoy.getDate()).padStart(2, '0')}`;
    const esHoy = fechaCierreElegida === hoyISO;

    const inicial = {};
    catalogo.forEach(c => c.productos.forEach(p => p.presentaciones.forEach(pres => {
      const key = `${p.nombre}|${pres}`;
      if (esHoy) {
        // Cierre de hoy: pre-llenar con stock actual del sistema
        inicial[key] = typeof stock[key] === 'object' ? (stock[key].recepcion || stock[key].tienda || 0) : 0;
      } else {
        // Cierre de día pasado: pre-llenar con el stock calculado al cierre de ese día
        inicial[key] = kardexDelDia[key]?.sistemaDia ?? 0;
      }
    })));
    setConteoFisico(inicial);
    setNotasConteo({});
    setConteoActivo(true);
  };

  const handleConteoChange = (key, val) => {
    const num = parseInt(val, 10);
    setConteoFisico(prev => ({ ...prev, [key]: isNaN(num) ? 0 : num }));
  };

  const guardarCierre = async () => {
    const dHoy = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Caracas"}));
    const hoyISO = `${dHoy.getFullYear()}-${String(dHoy.getMonth() + 1).padStart(2, '0')}-${String(dHoy.getDate()).padStart(2, '0')}`;
    const esHoy = fechaCierreElegida === hoyISO;

    const msgConfirm = esCierreRetroactivo
      ? `¿Estás seguro de registrar el cierre FÍSICO RETROACTIVO de Recepción para un día anterior?\n\n⚠️ El stock REAL del sistema NO se ajustará (solo se guarda el reporte con los datos calculados de ese día).`
      : "¿Estás seguro de registrar el cierre físico de Recepción?";

    dialogs.confirm(msgConfirm, async () => {
      const productosCierre = [];
      let totalDiferencias = 0;
      const stockRef = doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock');
      const updates = {};
      
      catalogo.forEach(c => c.productos.forEach(p => p.presentaciones.forEach(pres => {
        const key = `${p.nombre}|${pres}`;
        const kData = kardexDelDia[key] || { ventas: 0, ingresos: 0, salidas: 0, inicioDia: 0, sistemaDia: 0 };
        
        // Usar los valores pre-calculados por el Kardex
        const sistema = kData.sistemaDia;
        const inicioDia = kData.inicioDia;
        const fisico = conteoFisico[key] ?? sistema;
        const diferencia = fisico - sistema; 
        
        if (diferencia !== 0) totalDiferencias++;
        
        productosCierre.push({ 
           categoria: c.categoria, 
           nombre: p.nombre, 
           presentacion: pres,
           inicioDia,
           ingresos: kData.ingresos,
           salidas: kData.salidas,
           ventas: kData.ventas,
           sistema, 
           fisico, 
           diferencia, 
           nota: notasConteo[key] || '' 
        });

        // Solo ajustar el stock real si es cierre del día actual y hay diferencias
        if (diferencia !== 0 && esHoy) {
           updates[key] = { recepcion: fisico };
        }
      })));

      const [year, month, day] = fechaCierreElegida.split('-');
      const fechaCierreFormat = `${day}/${month}/${year}`;

      const nuevoCierre = { 
         fecha: fechaCierreFormat, 
         timestamp: Date.now(), 
         creadoPor: perfil?.nombre || 'Recepcionista', 
         totalItemsAuditados: productosCierre.length, 
         anomaliasDetectadas: totalDiferencias, 
         productos: productosCierre, 
         auditado: false,
         esCierreRetroactivo: esCierreRetroactivo 
      };

      try {
        await addDoc(collection(db, 'artifacts', appId, 'public', 'data', 'cierres_recepcion'), nuevoCierre);
        if (Object.keys(updates).length > 0) { 
           await setDoc(stockRef, updates, { merge: true }); 
        }
        loggear('CIERRE_RECEPCION_FISICO', `Cierre ${esCierreRetroactivo ? 'RETROACTIVO' : ''} registrado con ${totalDiferencias} diferencias para la fecha ${fechaCierreFormat}.`);
        setConteoActivo(false);
        setVista('auditoria');
        dialogs.confirm("Cierre guardado con éxito. ¿Deseas descargar el reporte en PDF ahora?", () => { imprimirPDF(nuevoCierre); }, "Reporte Listo");
      } catch (error) { console.error(error); dialogs.alert("Error al guardar el cierre.", "Fallo del Sistema"); }
    }, esCierreRetroactivo ? "Cierre Retroactivo" : "Confirmar Cierre");
  };

  const generarCSV = (cierre) => {
    let csv = 'Categoria,Producto,Presentacion,Inicio Dia,Ingresos (Envios),Salidas,Ventas,Stock Sistema,Conteo Fisico,Diferencia,Estatus,Notas\n';
    cierre.productos.forEach(p => {
      const estatus = p.diferencia === 0 ? 'OK' : (p.diferencia > 0 ? 'SOBRANTE' : 'FALTANTE');
      csv += `"${p.categoria}","${p.nombre}","${p.presentacion}",${p.inicioDia||0},${p.ingresos||0},${p.salidas||0},${p.ventas||0},${p.sistema},${p.fisico},${p.diferencia},"${estatus}","${p.nota}"\n`;
    });
    const blob = new Blob(["\uFEFF" + csv], { type: 'text/csv;charset=utf-8;' }); 
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Cierre_Recepcion_${cierre.fecha.replace(/\//g, '-')}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const imprimirPDF = (cierre) => {
    const printWindow = window.open('', '_blank');
    if(!printWindow) return dialogs.alert("Permite las ventanas emergentes (Pop-ups) para generar el PDF.");
    
    let html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Reporte Cierre Recepción - ${cierre.fecha}</title>
        <style>
          @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;700;900&display=swap');
          body { font-family: 'Inter', sans-serif; padding: 40px; color: #1e293b; max-width: 1050px; margin: 0 auto; }
          .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #9333ea; padding-bottom: 20px; margin-bottom: 20px; }
          .logo { height: 60px; object-fit: contain; }
          h1 { color: #0f172a; font-weight: 900; margin: 0; font-size: 24px; text-transform: uppercase; }
          .meta-info { margin-bottom: 20px; background: #faf5ff; padding: 20px; border-radius: 12px; border: 1px solid #e9d5ff; display: flex; justify-content: space-between;}
          .meta-box p { margin: 5px 0; font-size: 14px; }
          .badge { display: inline-block; padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: bold; text-transform: uppercase; }
          .badge-ok { background: #dcfce7; color: #166534; }
          .badge-warn { background: #fee2e2; color: #991b1b; }
          .badge-retro { background: #fff7ed; color: #c2410c; border: 1px solid #fdba74; }
          .status-box { padding: 15px; border-radius: 8px; font-weight: 900; text-align: center; border: 1px solid currentColor; margin-bottom: 30px; font-size: 13px; letter-spacing: 1px; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; }
          th, td { border-bottom: 1px solid #e2e8f0; padding: 12px 6px; text-align: left; }
          th { background-color: #f8fafc; color: #475569; font-weight: 700; text-transform: uppercase; font-size: 10px; }
          .ok { color: #166534; font-weight: bold; }
          .faltante { color: #dc2626; font-weight: bold; }
          .sobrante { color: #ea580c; font-weight: bold; }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <h1>Cierre de Inventario: Recepción</h1>
            <p style="color: #64748b; margin-top: 5px; font-size: 14px; font-weight: bold;">Auditoría Diaria de Tienda</p>
          </div>
          <img src="${BRAND_LOGO}" class="logo" alt="Bluher Logo"/>
        </div>
        <div class="meta-info">
           <div class="meta-box"><p><strong>Fecha del Cierre:</strong> ${cierre.fecha}</p><p><strong>Operador Responsable:</strong> ${cierre.creadoPor}</p>${cierre.esCierreRetroactivo ? '<p><span class="badge badge-retro">CIERRE RETROACTIVO</span></p>' : ''}</div>
           <div class="meta-box" style="text-align: right;">
              <p><strong>Total Items Auditados:</strong> ${cierre.totalItemsAuditados}</p>
              <p><strong>Resultado:</strong> 
                 <span class="badge ${cierre.anomaliasDetectadas === 0 ? 'badge-ok' : 'badge-warn'}">${cierre.anomaliasDetectadas === 0 ? 'Inventario Cuadra' : cierre.anomaliasDetectadas + ' Diferencias'}</span>
              </p>
           </div>
        </div>
        <div class="status-box" style="background: ${cierre.auditado ? '#dcfce7' : '#fffbeb'}; color: ${cierre.auditado ? '#166534' : '#b45309'};">
           ${cierre.auditado ? 'AUDITORÍA VALIDADA POR: ' + (cierre.auditadoPor || 'AUDITOR').toUpperCase() : 'CIERRE PENDIENTE DE AUDITORÍA OFICIAL'}
        </div>
        <table>
          <thead>
            <tr>
              <th>Categoría</th>
              <th>Producto</th>
              <th style="text-align:center;">Inicio Día</th>
              <th style="text-align:center; color:#2563eb;">Ingresos</th>
              <th style="text-align:center; color:#ea580c;">Salidas</th>
              <th style="text-align:center; color:#059669;">Ventas</th>
              <th style="text-align:center; background:#f8fafc;">Stock Sist.</th>
              <th style="text-align:center;">Stock Físico</th>
              <th style="text-align:center;">Diferencia</th>
              <th>Notas Adicionales</th>
            </tr>
          </thead>
          <tbody>
    `;
    cierre.productos.forEach(p => {
       const claseDif = p.diferencia === 0 ? 'ok' : (p.diferencia < 0 ? 'faltante' : 'sobrante');
       const textDif = p.diferencia === 0 ? 'OK' : (p.diferencia > 0 ? '+'+p.diferencia : p.diferencia);
       const ini = p.inicioDia !== undefined ? p.inicioDia : '-';
       const ing = p.ingresos !== undefined ? p.ingresos : '-';
       const sal = p.salidas !== undefined ? p.salidas : '-';
       const vta = p.ventas !== undefined ? p.ventas : '-';

       html += `<tr>
         <td>${p.categoria}</td>
         <td><strong>${p.nombre}</strong><br><span style="color:#64748b; font-size:10px;">${p.presentacion}</span></td>
         <td style="text-align:center;">${ini}</td>
         <td style="text-align:center; color:#2563eb; font-weight:bold;">${ing}</td>
         <td style="text-align:center; color:#ea580c; font-weight:bold;">${sal}</td>
         <td style="text-align:center; color:#059669; font-weight:bold;">${vta}</td>
         <td style="text-align:center; font-weight:bold; font-size:13px; background:#f8fafc;">${p.sistema}</td>
         <td style="text-align:center; font-weight:900; font-size:13px;">${p.fisico}</td>
         <td class="${claseDif}" style="text-align:center;">${textDif}</td>
         <td><i>${p.nota || '-'}</i></td>
       </tr>`;
    });
    html += `</tbody></table>
        <div style="margin-top: 50px; text-align: center; border-top: 1px dashed #cbd5e1; padding-top: 20px;">
             <p style="margin-bottom: 40px; color: #1e293b; font-weight: bold;">Firma del Encargado / Auditor</p>
             <p>_____________________________________</p>
        </div>
      </body></html>`;
    printWindow.document.write(html);
    printWindow.document.close();
    setTimeout(() => { printWindow.print(); }, 1000);
  };

  const dejarComentarioAuditoria = async (cierre) => {
    dialogs.prompt("Escribe un comentario o nota de auditoría para este cierre:", async (nota) => {
       if(!nota) return;
       try {
          const notasExistentes = cierre.notasAuditoria || [];
          const nuevasNotas = [...notasExistentes, { fecha: Date.now(), texto: nota, autor: perfil?.nombre || 'Auditor' }];
          await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'cierres_recepcion', cierre.id), { notasAuditoria: nuevasNotas });
          loggear('AUDITORIA_CIERRE_REC', `Se añadió comentario en cierre de ${cierre.fecha}`);
          cargarCierres();
       } catch(e) { console.error(e); }
    }, "Añadir Nota a Cierre");
  };

  const renderTarjetaPedido = (p) => {
    const urlValidacion = p.linkComprobante || p.fotoPago || p.comprobantePago || "";
    const fotosPaquete = obtenerFotosProductosPedido(p);
    const urlExtracto = p.linkExtracto || p.extractoBancario || p.fotoExtracto || "";
    const imagenesTarjeta = [
      ...(typeof urlValidacion === 'string' && urlValidacion.startsWith('http') ? [{ url: urlValidacion, txt: 'Pago', esPaquete: false }] : []),
      ...(typeof urlExtracto === 'string' && urlExtracto.startsWith('http') ? [{ url: urlExtracto, txt: 'Extracto', esPaquete: false }] : []),
      ...fotosPaquete
        .filter((u) => typeof u === 'string' && u.startsWith('http'))
        .map((url, idx) => ({
          url,
          txt: fotosPaquete.length > 1 ? `Paq. #${idx + 1}` : 'Paquete',
          esPaquete: true,
          idxPaquete: idx
        }))
    ];

    return (
      <div key={p.id} className={`relative bg-slate-50 dark:bg-slate-800/50 p-5 rounded-3xl border-2 transition-all shadow-sm flex flex-col h-full ${p.status === 'Despachado' ? 'border-emerald-200 dark:border-emerald-800/50 opacity-80' : p.tipoDespacho === 'Delivery' ? 'border-fuchsia-200 dark:border-fuchsia-800/50' : 'border-purple-200 dark:border-purple-800/50'}`}>
        <div
          onClick={puedeReordenar ? () => setModalOrdenEntregas({
            tipo: normalizarTipoDespacho(p.tipoDespacho),
            fechaIso: ddmmyyyyToIso(p.fechaDespacho) || fechaFiltro || getHoyISO(),
            pedidoId: p.id
          }) : undefined}
          title={puedeReordenar ? 'Clic para ajustar número y orden de entrega' : undefined}
          className={`absolute -top-3 -left-3 ${normalizarTipoDespacho(p.tipoDespacho) === 'Delivery' ? 'bg-fuchsia-600' : 'bg-purple-600'} text-white w-9 h-9 rounded-full flex items-center justify-center font-black border-2 border-white dark:border-slate-800 shadow-md text-lg ${puedeReordenar ? 'cursor-pointer hover:scale-110 transition-transform' : ''}`}
        >
          {numeracionDiaria[p.id] || '-'}
        </div>
        
        <div className="flex justify-between items-start mb-3 pl-5">
           <div className="flex-grow pr-2">
             <div className="text-base font-black text-slate-800 dark:text-slate-100 leading-tight break-words">{p.clienteNombre}</div>
             <div className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mt-0.5">Tlf: {p.clienteTelefono}</div>
           </div>
           {p.tipoDespacho === 'Delivery' ? (
              <span className="bg-fuchsia-100 text-fuchsia-700 px-2 py-1 rounded-lg flex items-center gap-1 text-[10px] font-black uppercase flex-shrink-0"><Bike size={12}/> Delivery</span>
           ) : (
              <span className="bg-purple-100 text-purple-700 px-2 py-1 rounded-lg flex items-center gap-1 text-[10px] font-black uppercase flex-shrink-0"><Store size={12}/> Tienda</span>
           )}
        </div>

        {p.tipoDespacho === 'Delivery' ? (
           <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-700 mb-2 text-xs">
             <span className="font-black text-fuchsia-600 dark:text-fuchsia-400">{p.deliveryFecha} a las {p.deliveryHora}</span>
           </div>
        ) : (
           <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-700 mb-2 text-xs">
             <span className="font-black text-purple-600 dark:text-purple-400 block break-words">{p.retiroNombre}</span>
             <span className="font-bold text-slate-500">C.I: {p.retiroCedula}</span>
           </div>
        )}

        <div className="bg-slate-100 dark:bg-slate-800 p-3 rounded-xl border border-slate-200 dark:border-slate-700 mb-3 text-xs space-y-2">
           <div className="flex items-center gap-1.5 text-blue-700 dark:text-blue-400 font-bold bg-blue-50 dark:bg-blue-900/30 p-2 rounded-lg">
              <MessageSquare size={14} className="flex-shrink-0" /> Asesora: {p.asesora || p.vendedor || p.vendedora || p.creadoPor || 'No especificada'}
           </div>
           <div className="text-[11px] text-slate-600 dark:text-slate-400 break-words pt-1"><strong>Dir:</strong> {p.direccion || 'Retiro en Tienda'}</div>
        </div>

        <div className="text-[11px] bg-white dark:bg-slate-900 p-3 rounded-xl whitespace-pre-wrap font-medium text-slate-600 dark:text-slate-300 mb-3 border border-slate-200 dark:border-slate-700 max-h-32 overflow-y-auto min-h-[60px]">
           <div className="font-black mb-1 uppercase text-[9px] tracking-widest text-slate-400">Contenido:</div>
           {typeof p.productos === 'string' ? p.productos : JSON.stringify(p.productos)}
        </div>

        <div className="flex flex-wrap gap-2.5 mb-4 bg-white dark:bg-slate-950 p-2 rounded-xl border border-slate-100 dark:border-slate-800/60 justify-center">
           {imagenesTarjeta.map((img, i) => (
              <div key={`${img.txt}_${i}`} className="flex flex-col items-center gap-0.5 relative">
                 <span className="text-[8px] font-black text-slate-400 uppercase">{img.txt}</span>
                 <div onClick={() => setPreviewImage(img.url)} className="block w-11 h-11 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 hover:scale-105 transition-all shadow-sm cursor-pointer">
                    <img src={getDirectUrl(img.url)} alt={img.txt} className="w-full h-full object-cover" onError={(e)=>{e.target.parentNode.style.display='none'}}/>
                 </div>
                 {img.esPaquete && (p.status !== 'Despachado' || fotosPaquete.length > 1) && (
                   <button
                     type="button"
                     onClick={(ev) => { ev.stopPropagation(); eliminarFotoEntrega(p, img.idxPaquete); }}
                     className="absolute top-2 -right-1.5 bg-red-600 hover:bg-red-700 text-white w-4 h-4 rounded-full flex items-center justify-center shadow"
                     title={`Quitar ${img.txt}`}
                   >
                     <X size={9} />
                   </button>
                 )}
              </div>
           ))}
        </div>

        <div className="mt-auto pt-3 border-t border-slate-200 dark:border-slate-700 flex flex-col gap-2.5">
           {p.status === 'Despachado' ? (
              <div className="flex flex-col gap-2">
                <div className="bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 font-black text-xs uppercase py-2.5 rounded-xl flex justify-center items-center gap-2 border border-emerald-200 dark:border-emerald-800/50">
                  <CheckCircle size={15}/> {p.entregadoSinFoto ? 'Entregado (Sin Foto)' : 'Entregado'}
                </div>
                {(p.entregadoSinFoto || p.motivoSinFoto) && (
                  <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/60 p-2.5 rounded-xl text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-1.5">
                    <MessageSquare size={13} className="shrink-0 mt-0.5 text-amber-600" />
                    <span><strong>Motivo sin foto:</strong> {p.motivoSinFoto || 'Cerrado con excepción operativa.'}</span>
                  </div>
                )}
                <label className="bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-purple-700 dark:text-purple-300 font-bold py-1.5 px-3 rounded-lg flex items-center justify-center gap-1.5 text-[11px] cursor-pointer transition-colors">
                  {subiendoFotoId === p.id ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                  Agregar foto adicional
                  <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => subirFotoEntrega(e, p)} disabled={subiendoFotoId === p.id} />
                </label>
                {[ROLES.ADMIN, ROLES.ADMINISTRACION, ROLES.DESPACHO].includes(perfil?.role) && (
                  <button onClick={() => devolverAPorEntregar(p)} className="text-slate-500 hover:text-sky-600 dark:text-slate-400 dark:hover:text-sky-400 text-[11px] font-bold underline decoration-slate-300 transition-colors py-1">
                    Corregir (Devolver a Pendiente Entrega)
                  </button>
                )}
              </div>
           ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                   <button onClick={()=>imprimirEtiqueta(p)} className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold py-2 rounded-lg flex items-center justify-center gap-1.5 text-xs hover:bg-slate-50 transition-colors"><Printer size={14}/> Etiqueta</button>
                   <label className={`font-bold py-2 rounded-lg flex items-center justify-center gap-1.5 text-xs transition-colors cursor-pointer border ${fotosPaquete.length > 0 ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-900/30 hover:bg-emerald-100' : 'bg-white border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300 hover:bg-slate-50'}`}>
                      {subiendoFotoId === p.id ? <Loader2 size={14} className="animate-spin"/> : (fotosPaquete.length > 0 ? <Plus size={14}/> : <Camera size={14}/>)}
                      {fotosPaquete.length > 0 ? `Foto (${fotosPaquete.length}) +` : 'Subir Foto'}
                      <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e)=>subirFotoEntrega(e, p)} disabled={subiendoFotoId === p.id}/>
                   </label>
                </div>
                <button onClick={()=>marcarComoEntregado(p)} disabled={fotosPaquete.length === 0 || subiendoFotoId === p.id} className="bg-purple-600 hover:bg-purple-700 text-white font-black py-2.5 rounded-xl flex items-center justify-center gap-2 text-xs transition-colors shadow-md disabled:opacity-50 uppercase tracking-widest"><CheckCircle size={15}/> Marcar Entregado</button>
                {fotosPaquete.length === 0 && (
                  <button
                    type="button"
                    onClick={() => abrirModalEntregaSinFoto(p)}
                    disabled={subiendoFotoId === p.id}
                    className="bg-amber-50 hover:bg-amber-100 dark:bg-amber-900/20 dark:hover:bg-amber-900/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70 font-bold py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 text-[11px] transition-colors"
                  >
                    <MessageSquare size={13} /> Cerrar sin foto (Dejar motivo)
                  </button>
                )}
              </>
           )}
        </div>
      </div>
    );
  };

  return (
    <div className="bg-white dark:bg-[#102034] p-4 md:p-6 rounded-xl shadow-card border border-[#C3C6D1]/75 dark:border-[#26364A] transition-colors animate-in fade-in">
       
       <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center mb-5 gap-3 border-b border-[#C3C6D1]/70 dark:border-[#26364A] pb-4">
         <div>
            <h2 className="font-display text-lg md:text-xl font-bold text-[#0B1C30] dark:text-white flex items-center gap-2"><Package size={20} className="text-[#006398] dark:text-[#93CCFF]" /> Recepción (Tienda y Delivery)</h2>
         </div>
         <div className="flex flex-wrap items-center gap-2">
           {puedeReordenar && (
             <button
               type="button"
               onClick={() => setModalOrdenEntregas({
                 tipo: tipoFiltro === 'Delivery' ? 'Delivery' : 'Tienda',
                 fechaIso: fechaFiltro || getHoyISO(),
                 pedidoId: null
               })}
               className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#006398] hover:bg-[#004F7A] text-white flex items-center gap-1.5 transition-colors shadow-sm"
               title="Ajustar número y orden real de entregas Tienda / Delivery"
             >
               <ArrowUpDown size={14} /> Ordenar Entregas
             </button>
           )}
           <div className="flex flex-wrap gap-1 bg-[#EFF4FF] dark:bg-[#0B1C30] p-1 rounded-lg border border-[#C3C6D1]/70 dark:border-[#26364A]">
             {[
                { id: 'pendientes', label: 'Todos Pendientes' },
                { id: 'retiros', label: 'Por Retirar' },
                { id: 'entregados', label: 'Historial' },
                { id: 'inventario', label: 'Cierre Físico' },
                { id: 'auditoria', label: 'Auditoría / Cierres' }
             ].map(v => (
                <button 
                   key={v.id} 
                   type="button"
                   onClick={()=>setVista(v.id)} 
                   className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${vista===v.id ? 'bg-[#001E40] dark:bg-[#006398] text-white shadow-sm':'text-[#43474F] dark:text-slate-300 hover:text-[#0B1C30] dark:hover:text-white'}`}
                >
                   {v.label}
                </button>
             ))}
           </div>
         </div>
       </div>

       {/* VISTA: CIERRE FÍSICO */}
       {vista === 'inventario' && (
         <div className="animate-in fade-in">
           {!conteoActivo ? (
             <div className="text-center py-16 bg-slate-50 dark:bg-slate-900/50 rounded-3xl border-2 border-dashed border-slate-200 dark:border-slate-700">
                <CheckSquare size={64} className="mx-auto text-purple-300 dark:text-purple-800 mb-6" />
                <h3 className="text-2xl font-black text-slate-700 dark:text-slate-200 mb-2">Auditoría Diaria de Recepción</h3>
                <p className="text-slate-500 dark:text-slate-400 max-w-md mx-auto mb-8">Compara el inventario físico en la tienda contra el registrado en Bluher Sys evaluando el Kárdex.</p>
                
                {/* Selector de fecha ANTES de iniciar conteo */}
                <div className="flex items-center justify-center gap-3 mb-6">
                   <label className="text-sm font-bold text-slate-600 dark:text-slate-300">Fecha a cerrar:</label>
                   <input 
                      type="date" 
                      value={fechaCierreElegida} 
                      max={getHoyISO()}
                      onChange={(e) => setFechaCierreElegida(e.target.value)}
                      className="bg-white dark:bg-slate-800 border-2 border-purple-200 dark:border-purple-700 rounded-xl px-4 py-2.5 text-sm font-bold text-slate-800 dark:text-slate-100 outline-none focus:border-purple-500"
                   />
                </div>

                {esCierreRetroactivo && (
                   <div className="max-w-md mx-auto mb-6 bg-amber-50 dark:bg-amber-900/20 border-2 border-amber-300 dark:border-amber-700 rounded-xl p-4 text-left">
                      <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-black text-sm mb-1">
                         <AlertTriangle size={16} /> Cierre Retroactivo
                      </div>
                      <p className="text-xs text-amber-600 dark:text-amber-500 font-medium">
                         Estás seleccionando un día anterior. El sistema calculará los movimientos de esa fecha y el stock al cierre de dicho día. El stock real NO se modificará, solo se genera el reporte.
                      </p>
                   </div>
                )}

                <button onClick={iniciarConteo} className="bg-purple-600 hover:bg-purple-700 text-white font-black py-4 px-8 rounded-xl shadow-lg transition-all hover:-translate-y-1">
                  Iniciar Conteo
                </button>
             </div>
           ) : (
             <div className="space-y-6">
               {/* Banner de cierre retroactivo */}
               {esCierreRetroactivo && (
                  <div className="bg-amber-50 dark:bg-amber-900/20 border-2 border-amber-300 dark:border-amber-700 p-4 rounded-2xl flex items-start gap-3">
                     <AlertTriangle size={20} className="text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                     <div>
                        <div className="font-black text-amber-800 dark:text-amber-300 text-sm">Modo Cierre Retroactivo — {fechaCierreElegida.split('-').reverse().join('/')}</div>
                        <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">La columna "Stock Sist." muestra el stock calculado al cierre de ese día (no el stock actual). Las diferencias NO ajustarán el inventario real.</p>
                     </div>
                  </div>
               )}

               <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-purple-50 dark:bg-purple-900/20 p-6 rounded-2xl border border-purple-100 dark:border-purple-800">
                  <div>
                    <h3 className="font-black text-purple-900 dark:text-purple-300 text-lg">Hoja de Trabajo Activa</h3>
                    <p className="text-sm font-medium text-purple-700 dark:text-purple-400">Las casillas ya tienen la cantidad del sistema calculada en base a los movimientos. Modifica solo donde haya diferencias.</p>
                  </div>
                  <div className="flex flex-wrap gap-3 w-full md:w-auto items-center">
                     {/* Selector de fecha durante el conteo */}
                     <div className="flex items-center gap-2 mr-2 border-r pr-4 border-purple-200 dark:border-purple-800">
                        <label className="text-xs font-bold text-purple-700 dark:text-purple-400 uppercase tracking-widest">Fecha:</label>
                        <input 
                           type="date" 
                           value={fechaCierreElegida} 
                           max={getHoyISO()}
                           onChange={(e) => setFechaCierreElegida(e.target.value)}
                           className="bg-white dark:bg-slate-800 border border-purple-200 dark:border-purple-700 rounded-lg px-2 py-2 text-sm font-bold text-slate-800 dark:text-slate-100 outline-none focus:border-purple-500"
                        />
                     </div>

                    <button onClick={()=>setConteoActivo(false)} className="flex-1 md:flex-none px-6 py-3 font-bold text-slate-600 bg-white dark:bg-slate-800 rounded-xl hover:bg-slate-100 transition-colors">Cancelar</button>
                    <button onClick={guardarCierre} className="flex-1 md:flex-none px-6 py-3 font-bold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 shadow-md flex items-center justify-center gap-2 transition-transform hover:-translate-y-0.5"><Save size={18}/> Finalizar y Guardar</button>
                  </div>
               </div>

               <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
                  <table className="w-full text-left text-sm border-collapse min-w-[1000px]">
                    <thead>
                      <tr className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        <th className="p-4 font-black">Producto</th>
                        <th className="p-4 font-black text-center w-24">Inicio Día</th>
                        <th className="p-4 font-black text-center w-24 text-blue-600">Ingresos</th>
                        <th className="p-4 font-black text-center w-24 text-orange-600">Salidas</th>
                        <th className="p-4 font-black text-center w-24 text-emerald-600">Ventas</th>
                        <th className="p-4 font-black text-center w-28">
                           {esCierreRetroactivo ? (
                              <div>
                                <div>Stock Sist.</div>
                                <div className="text-[9px] font-normal text-slate-400 normal-case tracking-normal">(fin de ese día)</div>
                              </div>
                           ) : 'Stock Sist.'}
                        </th>
                        <th className="p-4 font-black text-center bg-purple-100 dark:bg-purple-900/40 w-32">Físico Tienda</th>
                        <th className="p-4 font-black text-center w-28">Diferencia</th>
                        <th className="p-4 font-black">Notas / Justificación</th>
                      </tr>
                    </thead>
                    <tbody>
                      {catalogo.map(c => c.productos.map(p => p.presentaciones.map(pres => {
                         const key = `${p.nombre}|${pres}`;
                         const kData = kardexDelDia[key] || { ventas: 0, ingresos: 0, salidas: 0, inicioDia: 0, sistemaDia: 0 };
                         
                         // Usar valores pre-calculados por el Kardex
                         const sistema = kData.sistemaDia;
                         const inicioDia = kData.inicioDia;
                         const fisico = conteoFisico[key] ?? sistema;
                         const diferencia = fisico - sistema;
                         
                         let badgeDif = <span className="text-slate-400 font-bold">OK</span>;
                         if (diferencia > 0) badgeDif = <span className="bg-emerald-100 text-emerald-700 px-2 py-1 rounded font-black text-xs uppercase tracking-widest">+ {diferencia} (Sob)</span>;
                         if (diferencia < 0) badgeDif = <span className="bg-red-100 text-red-700 px-2 py-1 rounded font-black text-xs uppercase tracking-widest">{diferencia} (Falt)</span>;

                         return (
                           <tr key={key} className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                              <td className="p-4">
                                <div className="font-bold text-slate-800 dark:text-slate-100">{p.nombre}</div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">{pres}</div>
                              </td>
                              <td className="p-4 text-center font-bold text-lg text-slate-500">{inicioDia}</td>
                              <td className="p-4 text-center font-bold text-lg text-blue-600">{kData.ingresos}</td>
                              <td className="p-4 text-center font-bold text-lg text-orange-600">{kData.salidas}</td>
                              <td className="p-4 text-center font-bold text-lg text-emerald-600">{kData.ventas}</td>
                              <td className="p-4 text-center font-black text-lg text-slate-800 dark:text-white bg-slate-50 dark:bg-slate-900/30">{sistema}</td>
                              <td className="p-4 text-center bg-purple-50 dark:bg-purple-900/20">
                                 <input 
                                   type="number" 
                                   min="0"
                                   className="w-full text-center p-2 rounded-lg font-black text-lg border-2 border-slate-200 dark:border-slate-600 focus:border-purple-500 outline-none bg-white dark:bg-slate-800 dark:text-white"
                                   value={fisico}
                                   onChange={(e) => handleConteoChange(key, e.target.value)}
                                 />
                              </td>
                              <td className="p-4 text-center">{badgeDif}</td>
                              <td className="p-4">
                                 <input 
                                   type="text" 
                                   placeholder={diferencia !== 0 ? "Requerido: ¿Por qué la diferencia?" : "Opcional..."}
                                   className={`w-full p-2 rounded-lg border-2 outline-none text-sm dark:bg-slate-800 dark:text-white ${diferencia !== 0 && !(notasConteo[key]||'') ? 'border-red-300 focus:border-red-500 bg-red-50' : 'border-slate-200 dark:border-slate-600 focus:border-purple-500'}`}
                                   value={notasConteo[key] || ''}
                                   onChange={(e) => setNotasConteo(prev => ({...prev, [key]: e.target.value}))}
                                 />
                              </td>
                           </tr>
                         );
                      })))}
                    </tbody>
                  </table>
               </div>
             </div>
           )}
         </div>
       )}

       {/* VISTA: AUDITORÍA DE CIERRES */}
       {vista === 'auditoria' && (
         <div className="animate-in fade-in space-y-6">
           <div className="flex flex-col sm:flex-row justify-between items-center bg-slate-50 dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-700">
              <div>
                <h3 className="font-black text-slate-700 dark:text-slate-200 text-lg flex items-center gap-2"><FileSpreadsheet className="text-emerald-600"/> Reportes Guardados (Recepción)</h3>
                <p className="text-sm text-slate-500">Consulta y descarga cierres de inventario.</p>
              </div>
           </div>

           <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
             {cargandoCierres ? (
                <div className="col-span-full py-10 flex justify-center"><Loader2 className="animate-spin text-purple-600" size={32} /></div>
             ) : cierresGuardados.length === 0 ? (
                <div className="col-span-full py-10 text-center text-slate-400 font-bold italic border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl">
                  No hay cierres de inventario registrados.
                </div>
             ) : (
                cierresGuardados.map(cierre => (
                  <div key={cierre.id} className="bg-white dark:bg-slate-800 border-2 border-slate-100 dark:border-slate-700 p-6 rounded-2xl shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between">
                     <div>
                       <div className="flex justify-between items-start mb-4">
                         <div className="flex flex-col gap-1">
                           <div className="bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-400 px-3 py-1 rounded-lg font-black text-sm tracking-widest">{cierre.fecha}</div>
                           {cierre.esCierreRetroactivo && (
                              <span className="bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest inline-block w-fit">Retroactivo</span>
                           )}
                         </div>
                         <div className="text-[10px] text-slate-400 font-bold uppercase text-right">Por: {cierre.creadoPor}</div>
                       </div>
                       
                       <div className="space-y-2 mb-6">
                         <div className="flex justify-between text-sm">
                           <span className="font-medium text-slate-500">Items Auditados:</span>
                           <span className="font-black text-slate-700 dark:text-slate-200">{cierre.totalItemsAuditados}</span>
                         </div>
                         <div className="flex justify-between text-sm">
                           <span className="font-medium text-slate-500">Estado:</span>
                           {cierre.anomaliasDetectadas === 0 
                             ? <span className="font-black text-emerald-600 flex items-center gap-1"><CheckCircle size={14}/> Perfecto</span>
                             : <span className="font-black text-red-500 flex items-center gap-1"><AlertTriangle size={14}/> {cierre.anomaliasDetectadas} Diferencias</span>
                           }
                         </div>
                       </div>
                       
                       {cierre.notasAuditoria && cierre.notasAuditoria.length > 0 && (
                          <div className="mb-4 bg-amber-50 dark:bg-amber-900/10 p-3 rounded-xl border border-amber-200 dark:border-amber-800">
                             <span className="text-[10px] font-black uppercase text-amber-700 dark:text-amber-400 tracking-widest mb-2 flex items-center gap-1">
                                <MessageSquare size={12}/> Comentarios de Auditoría:
                             </span>
                             <div className="space-y-2">
                               {cierre.notasAuditoria.map((n, i) => (
                                  <div key={i} className="text-[11px] text-amber-900 dark:text-amber-200 bg-white dark:bg-slate-800 p-2 rounded-lg shadow-sm border border-amber-100 dark:border-amber-800/50">
                                     <div className="font-bold mb-0.5 opacity-80">{n.autor} <span className="font-normal text-[9px]">({new Date(n.fecha).toLocaleDateString()})</span>:</div>
                                     <div className="italic leading-snug">"{n.texto}"</div>
                                  </div>
                               ))}
                             </div>
                          </div>
                       )}
                     </div>
                     
                     <div className="flex flex-col gap-2 mt-4 pt-4 border-t border-slate-100 dark:border-slate-700">
                       <div className="flex gap-2">
                          <button onClick={() => imprimirPDF(cierre)} className="flex-1 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:hover:bg-rose-900/50 dark:text-rose-400 font-bold rounded-xl flex justify-center items-center gap-2 transition-colors text-sm">
                             <FileOutput size={16}/> PDF
                          </button>
                          <button onClick={() => generarCSV(cierre)} className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-200 font-bold rounded-xl flex justify-center items-center gap-2 transition-colors text-sm">
                             <Download size={16}/> Excel
                          </button>
                       </div>
                       {esAuditor && (
                          <button onClick={() => dejarComentarioAuditoria(cierre)} className="w-full mt-1 py-2 bg-purple-50 hover:bg-purple-100 text-purple-700 rounded-xl font-bold text-xs transition-colors flex items-center justify-center gap-1.5 border border-purple-200">
                             <MessageSquare size={14}/> Dejar Observación
                          </button>
                       )}
                     </div>
                  </div>
                ))
             )}
           </div>
         </div>
       )}

       {/* VISTAS DE PEDIDOS */}
       {['pendientes', 'retiros', 'entregados'].includes(vista) && (
         <>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-5 bg-slate-50 dark:bg-slate-900/50 p-3 rounded-2xl border border-slate-200 dark:border-slate-700">
               <div className="relative md:col-span-2">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16}/>
                  <input type="text" placeholder="Buscar cliente..." className="w-full pl-9 pr-3 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 text-sm font-bold outline-none focus:border-purple-500" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
               </div>
               
               <div className="flex w-full relative">
                  <input type="date" value={fechaFiltro} onChange={(e)=>setFechaFiltro(e.target.value)} className="w-full p-2.5 border border-slate-200 dark:border-slate-700 rounded-l-xl bg-white dark:bg-slate-900 text-sm font-bold outline-none focus:border-purple-500" title="Filtrar por fecha" />
                  <button onClick={()=>setFechaFiltro('')} className={`px-4 border border-l-0 border-slate-200 dark:border-slate-700 rounded-r-xl font-bold text-xs transition-colors outline-none focus:border-purple-500 ${!fechaFiltro ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-400' : 'bg-slate-50 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:bg-slate-800'}`} title="Ver todas las fechas">
                     {fechaFiltro ? 'X' : 'Todas'}
                  </button>
               </div>

               <select value={tipoFiltro} onChange={(e)=>setTipoFiltro(e.target.value)} className="w-full p-2.5 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 text-sm font-bold cursor-pointer outline-none focus:border-purple-500">
                  <option value="Todos">Todos</option>
                  <option value="Tienda">Tienda</option>
                  <option value="Delivery">Delivery</option>
               </select>
            </div>

            {listado.length === 0 ? (
               <div className="p-10 text-center text-slate-400 font-bold border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-3xl">No hay paquetes para mostrar.</div>
            ) : vista === 'entregados' ? (
               <div className="space-y-8">
                  <div>
                     <div className="mb-3 border-b border-purple-100 dark:border-purple-800 pb-1 flex items-center gap-2 text-purple-700 dark:text-purple-400">
                        <Store size={18} /><h3 className="text-lg font-black">Entregas en Tienda</h3>
                     </div>
                     <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                        {listado.filter(p => normalizarTipoDespacho(p.tipoDespacho) === 'Tienda').sort((a, b) => ((numeracionDiaria[a.id] ?? 999999) - (numeracionDiaria[b.id] ?? 999999)) || ((a.fechaCreacion || 0) - (b.fechaCreacion || 0))).map(p => renderTarjetaPedido(p))}
                     </div>
                  </div>
                  <div>
                     <div className="mb-3 border-b border-fuchsia-100 dark:border-fuchsia-800 pb-1 flex items-center gap-2 text-fuchsia-700 dark:text-fuchsia-400">
                        <Bike size={18} /><h3 className="text-lg font-black">Deliverys</h3>
                     </div>
                     <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                        {listado.filter(p => normalizarTipoDespacho(p.tipoDespacho) === 'Delivery').sort((a, b) => ((numeracionDiaria[a.id] ?? 999999) - (numeracionDiaria[b.id] ?? 999999)) || ((a.fechaCreacion || 0) - (b.fechaCreacion || 0))).map(p => renderTarjetaPedido(p))}
                     </div>
                  </div>
               </div>
            ) : (
               <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {listado.map(p => renderTarjetaPedido(p))}
               </div>
            )}
         </>
       )}

       {/* MODAL CERRAR ENTREGA SIN FOTO (EXCEPCIÓN CON MOTIVO OBLIGATORIO) */}
       {modalSinFoto && (
         <div className="fixed inset-0 z-[350] bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
           <div className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-md shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
             <div className="p-5 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center bg-amber-50 dark:bg-amber-950/30">
               <h3 className="text-base font-black text-amber-900 dark:text-amber-300 flex items-center gap-2">
                 <AlertTriangle size={18} /> Cerrar Entrega sin Foto
               </h3>
               <button
                 type="button"
                 onClick={() => !modalSinFoto.guardando && setModalSinFoto(null)}
                 className="p-1.5 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full"
               >
                 <X size={18} />
               </button>
             </div>
             <div className="p-5 space-y-4">
               <div className="bg-slate-50 dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                 <div className="font-black text-slate-800 dark:text-slate-100">{modalSinFoto.pedido.clienteNombre}</div>
                 <div className="text-slate-500 font-semibold mt-0.5">{modalSinFoto.pedido.tipoDespacho} · {modalSinFoto.pedido.retiroNombre || modalSinFoto.pedido.direccion || 'Entrega directa'}</div>
               </div>

               <div>
                 <label className="text-[10px] font-black uppercase text-slate-500 block mb-1.5">Motivos rápidos (opcional):</label>
                 <div className="flex flex-wrap gap-1.5">
                   {[
                     'Jornada especial de ventas fuera de la oficina (sin foto)',
                     'Entrega en evento / operativo externo',
                     'Incidencia de cámara o equipo al entregar'
                   ].map((preset) => (
                     <button
                       key={preset}
                       type="button"
                       onClick={() => setModalSinFoto(prev => (prev ? { ...prev, motivo: preset } : prev))}
                       className="text-[10px] font-bold bg-amber-50 hover:bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-800 transition-colors text-left"
                     >
                       {preset}
                     </button>
                   ))}
                 </div>
               </div>

               <div>
                 <label className="text-[10px] font-black uppercase text-slate-500 block mb-1.5">
                   Mensaje / Justificación (Obligatorio para auditoría):
                 </label>
                 <textarea
                   rows={3}
                   value={modalSinFoto.motivo}
                   onChange={(e) => setModalSinFoto(prev => (prev ? { ...prev, motivo: e.target.value } : prev))}
                   placeholder="Ej: Jornada especial de ventas fuera de la oficina, entregado personalmente al cliente..."
                   className="w-full p-3 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold outline-none focus:border-amber-500 resize-none dark:text-white"
                 />
               </div>
             </div>
             <div className="p-4 border-t border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 flex justify-end gap-2">
               <button
                 type="button"
                 onClick={() => setModalSinFoto(null)}
                 disabled={modalSinFoto.guardando}
                 className="px-4 py-2.5 rounded-xl font-bold text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
               >
                 Cancelar
               </button>
               <button
                 type="button"
                 onClick={confirmarEntregaSinFoto}
                 disabled={modalSinFoto.guardando}
                 className="px-5 py-2.5 rounded-xl font-black text-xs bg-amber-600 hover:bg-amber-700 text-white shadow-sm flex items-center gap-1.5 disabled:opacity-50"
               >
                 {modalSinFoto.guardando ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                 Confirmar Entrega Sin Foto
               </button>
             </div>
           </div>
         </div>
       )}

       {/* MODAL REORDENAR ENTREGAS (ADMIN Y ADMINISTRACIÓN) */}
       {puedeReordenar && modalOrdenEntregas && (
         <Suspense fallback={null}>
           <ModalOrdenarEntregas
             isOpen={Boolean(modalOrdenEntregas)}
             onClose={() => setModalOrdenEntregas(null)}
             pedidos={pedidos}
             fechaInicialIso={modalOrdenEntregas.fechaIso}
             tipoInicial={modalOrdenEntregas.tipo}
             pedidoDestacadoId={modalOrdenEntregas.pedidoId}
             incluirPendientesInicial={false}
             db={db}
             appId={appId}
             perfil={perfil}
             loggear={loggear}
             dialogs={dialogs}
           />
         </Suspense>
       )}

       {/* MODAL PARA PREVISUALIZACIÓN DE IMÁGENES COMPLETA */}
       {previewImage && (
         <div className="fixed inset-0 z-[400] bg-black/95 backdrop-blur-md flex flex-col items-center justify-center p-4" onClick={() => setPreviewImage(null)}>
           <button onClick={() => setPreviewImage(null)} className="absolute top-6 right-6 text-white bg-white/20 p-2 rounded-full hover:bg-white/40 transition-colors"><X size={24}/></button>
           <img src={getDirectUrl(previewImage)} alt="Vista Previa" className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl object-contain"/>
         </div>
       )}
    </div>
  );
}