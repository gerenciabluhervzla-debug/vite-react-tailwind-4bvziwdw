import React, { useState, useEffect, useMemo, lazy, Suspense } from 'react';
import { ShoppingCart, ClipboardList, Clock, Store, Link, AlertTriangle, Sparkles, Loader2, Gift, Package, Search, CheckCircle, FileText, XCircle, MessageCircle, ShieldCheck, Percent, FileType, Ban, MessageSquare, Truck, StoreIcon, Bike, DollarSign, Calculator } from 'lucide-react';
import { Input, InputDark, StatusBadge, ViewSkeleton } from '../components/ui';
import SelectorZonaDelivery from '../components/ventas/SelectorZonaDelivery';
import { DEFAULT_ZONAS_DELIVERY } from '../utils/zonasDelivery';

const ModalCatalogo = lazy(() => import('../components/modals/ModalCatalogo'));
const CotizacionRapida = lazy(() => import('../components/ventas/CotizacionRapida'));
import { updateDoc, doc, addDoc, collection } from 'firebase/firestore';
import { WORKER_GEMINI_URL, URL_GOOGLE_SCRIPT } from '../config/firebase';
import { compressImage, fileToBase64, obtenerFotosProductosPedido } from '../utils/image';
import { ROLES, RIF_EMPRESA_TEALCA, esTealcaEnvioCredito } from '../config/constants';
import { limpiarCampoContacto } from '../utils/clientes';
import { eliminarBorradorCotizacion } from '../utils/cotizacionStorage';
import { analizarPagoPedido, tieneDesglosePagos } from '../utils/pagos';
import { calcularNumeracionDiaria, normalizarTipoDespacho } from '../utils/numeracion';

export default function PanelVentas({
  perfil, pedidos, catalogo, stock, config, zonasDelivery = DEFAULT_ZONAS_DELIVERY, db, appId, loggear, dialogs, cambiarEstadoPedido,
  clientePreCargado, setClientePreCargado, onPedidosHistoricosEncontrados // Props CRM e historial
}) {

  const puedeCrear = [ROLES.ADMIN, ROLES.VENTAS, ROLES.ADMINISTRACION].includes(perfil?.role);
  const esAdmin = perfil?.role === ROLES.ADMIN;
  const [vista, setVista] = useState(puedeCrear ? 'nuevo' : 'historial');

  const getLocalToday = () => {
    const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Caracas" }));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const defaultForm = {
    tipoDespacho: 'Nacional',
    costoEnvio: '',
    retiroNombre: '', retiroCedula: '', retiroTelefono: '',
    deliveryFecha: getLocalToday(), deliveryHora: '',
    clienteNombre: '', clienteCedula: '', clienteTelefono: '', courier: '', pagoEnvio: 'COD', origenPedido: '',
    direccion: '', productos: '', carritoObj: null, asesora: perfil?.nombre || '', referencia: '', moneda: '',
    montoPago: '0', tasa: config.tasaDia || '1', esMercadoLibre: false, linkGuiaML: '', esRegalo: false,
    descuentoPorcentaje: '0', pagoAdicional: '', refAdicional: '', numeroControlML: '', notaVentas: '',

    carritoObsequiosObj: null,
    montoObsequios: '0',
    montoCreditoRegalo: '',

    // Nuevos campos para consignaciones y precios dinámicos
    esConsignacion: false,
    esAbono: false,
    preciosPersonalizados: {}
  };

  const [formData, setFormData] = useState(defaultForm);
  const [modoCatalogo, setModoCatalogo] = useState('venta');
  const [editId, setEditId] = useState(null);
  const [pedidoDevuelto, setPedidoDevuelto] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [subiendoML, setSubiendoML] = useState(false);
  const [textoCrudo, setTextoCrudo] = useState('');
  const [analizando, setAnalizando] = useState(false);
  const [isCatalogOpen, setIsCatalogOpen] = useState(false);

  const [busquedaCliente, setBusquedaCliente] = useState('');
  const [fechaHistorial, setFechaHistorial] = useState(getLocalToday());
  const [filtroStatus, setFiltroStatus] = useState('Todos');
  const [filtroTipoDespacho, setFiltroTipoDespacho] = useState('Todos');
  const [filtroAsesora, setFiltroAsesora] = useState('Todas');

  const [mostrarSugerencias, setMostrarSugerencias] = useState(false);
  const [mismoClienteRetira, setMismoClienteRetira] = useState(false);
  const [zonaDeliveryVenta, setZonaDeliveryVenta] = useState(null);
  const [cotizacionOrigenId, setCotizacionOrigenId] = useState(null);
  const [borradoresRefreshKey, setBorradoresRefreshKey] = useState(0);
  const [cotizacionMontada, setCotizacionMontada] = useState(false);

  useEffect(() => {
    if (vista === 'cotizacion') setCotizacionMontada(true);
  }, [vista]);

  const { pedidosWeb, enEspera, pedidosRechazados } = useMemo(() => {
    const web = [];
    const espera = [];
    const rechazados = [];
    for (let i = 0; i < pedidos.length; i++) {
      const p = pedidos[i];
      if (p.esPublico && p.status === 'Por Pagar / Cotización') web.push(p);
      if (p.status === 'En Espera (Sin Stock)') espera.push(p);
      if (p.status === 'Rechazado' && !p.esPublico) rechazados.push(p);
    }
    return { pedidosWeb: web, enEspera: espera, pedidosRechazados: rechazados };
  }, [pedidos]);

  const fechaHoy = new Date().toLocaleDateString('es-VE');
  const tasaActualizadaHoy = config?.ultimaActualizacion === fechaHoy;
  const hoyTimestamp = new Date().getTime();

  const isGlobalDiscountActive = config?.descuentoGlobalActivo &&
    config?.descuentoGlobalPorcentaje > 0 &&
    config?.descuentoGlobalInicio && config?.descuentoGlobalFin &&
    hoyTimestamp >= new Date(config.descuentoGlobalInicio + 'T00:00:00').getTime() &&
    hoyTimestamp <= new Date(config.descuentoGlobalFin + 'T23:59:59').getTime();

  const globalDiscountPercent = isGlobalDiscountActive ? parseFloat(config.descuentoGlobalPorcentaje) : 0;

  // Lógica para detectar si hoy es lunes (Día 1 de la semana)
  const esLunes = new Date().getDay() === 1;

  useEffect(() => {
    if (clientePreCargado) {
      const dirLimpia = limpiarCampoContacto(clientePreCargado.direccion, ['No especificada']);
      const ciLimpia = limpiarCampoContacto(clientePreCargado.cedula, ['S/N']);
      const tlfLimpio = limpiarCampoContacto(clientePreCargado.telefono, ['S/N']);
      const tipoRaw = clientePreCargado.tipoDespacho === 'Entrega en tienda'
        ? 'Tienda'
        : clientePreCargado.tipoDespacho;
      const tipoFinal = ['Nacional', 'Tienda', 'Delivery'].includes(tipoRaw)
        ? tipoRaw
        : 'Nacional';

      setFormData(prev => ({
        ...prev,
        clienteNombre: clientePreCargado.nombre || '',
        clienteCedula: ciLimpia,
        clienteTelefono: tlfLimpio,
        direccion: dirLimpia,
        courier: clientePreCargado.courier || prev.courier,
        tipoDespacho: tipoFinal
      }));
      setMismoClienteRetira(false);
      if (puedeCrear) setVista('nuevo');

      if (setClientePreCargado) {
        setClientePreCargado(null);
      }
    }
  }, [clientePreCargado, setClientePreCargado, puedeCrear]);

  const clientesUnicos = useMemo(() => {
    const map = new Map();
    pedidos.forEach(p => {
      if (!p.clienteNombre) return;
      const key = p.clienteNombre.toLowerCase().trim();
      const dirLimpia = limpiarCampoContacto(p.direccion, ['No especificada']);
      const ciLimpia = limpiarCampoContacto(p.clienteCedula, ['S/N']);
      const tlfLimpio = limpiarCampoContacto(p.clienteTelefono, ['S/N']);
      const existente = map.get(key);

      if (!existente || (p.fechaCreacion || 0) >= (existente.fechaCreacion || 0)) {
        map.set(key, {
          nombre: p.clienteNombre,
          cedula: ciLimpia || existente?.cedula || '',
          telefono: tlfLimpio || existente?.telefono || '',
          direccion: dirLimpia || existente?.direccion || '',
          courier: p.courier || existente?.courier || '',
          fechaCreacion: p.fechaCreacion || 0
        });
      }
    });
    return Array.from(map.values());
  }, [pedidos]);

  const asesorasUnicas = useMemo(() => {
    const names = pedidos.filter(p => p.asesora).map(p => p.asesora.trim());
    return ['Todas', ...Array.from(new Set(names))].sort();
  }, [pedidos]);

  const numeracionDiaria = useMemo(() => {
    const validadosMap = calcularNumeracionDiaria(pedidos, { incluirPendientes: false });
    const conPendientesMap = calcularNumeracionDiaria(pedidos, { incluirPendientes: true });
    return { ...conPendientesMap, ...validadosMap };
  }, [pedidos]);

  const pedidosHistorialOrganizados = useMemo(() => {
    let lista = pedidos.filter(p => !p.esPublico);

    if (busquedaCliente.trim()) {
      const b = busquedaCliente.toLowerCase();
      lista = lista.filter(p =>
        p.clienteNombre?.toLowerCase().includes(b) ||
        p.clienteTelefono?.includes(b)
      );
    }

    if (fechaHistorial) {
      const [year, month, day] = fechaHistorial.split('-');
      const fechaFiltroStr = `${day}/${month}/${year}`;
      lista = lista.filter(p => p.fechaDespacho === fechaFiltroStr);
    }

    if (filtroStatus !== 'Todos') {
      if (filtroStatus === 'Validados') {
        lista = lista.filter(p => p.status === 'Validado');
      } else {
        lista = lista.filter(p => p.status === filtroStatus);
      }
    }

    if (filtroTipoDespacho !== 'Todos') {
      lista = lista.filter(p => (p.tipoDespacho || 'Nacional') === filtroTipoDespacho);
    }

    if (filtroAsesora !== 'Todas') {
      lista = lista.filter(p => p.asesora === filtroAsesora);
    }

    lista.sort((a, b) => b.fechaCreacion - a.fechaCreacion);
    return lista;
  }, [pedidos, busquedaCliente, fechaHistorial, filtroStatus, filtroTipoDespacho, filtroAsesora]);

  useEffect(() => {
    let subVentas = 0;
    if (formData.carritoObj) {
      Object.entries(formData.carritoObj).forEach(([key, qty]) => {
        // Validación de precio temporal modificado por la asesora
        if (formData.preciosPersonalizados && formData.preciosPersonalizados[key]) {
          subVentas += (parseFloat(formData.preciosPersonalizados[key]) * qty);
        } else {
          const [n, p] = key.split('|');
          catalogo.forEach(cat => cat.productos.forEach(prod => {
            if (prod.nombre === n) {
              const i = prod.presentaciones.indexOf(p);
              if (i >= 0 && prod.precios) subVentas += (prod.precios[i] * qty);
            }
          }));
        }
      });
    }

    let subObsequios = 0;
    if (formData.carritoObsequiosObj) {
      Object.entries(formData.carritoObsequiosObj).forEach(([key, qty]) => {
        const [n, p] = key.split('|');
        catalogo.forEach(cat => cat.productos.forEach(prod => { if (prod.nombre === n) { const i = prod.presentaciones.indexOf(p); if (i >= 0 && prod.precios) subObsequios += (prod.precios[i] * qty); } }));
      });
    }

    const subConCampaña = subVentas * (1 - globalDiscountPercent / 100);
    const dExtra = parseFloat(formData.descuentoPorcentaje) || 0;
    const finalProducts = subConCampaña * (1 - dExtra / 100);

    let costoEnvioFinal = 0;
    if (formData.tipoDespacho === 'Delivery' || (formData.tipoDespacho === 'Nacional' && formData.pagoEnvio === 'PAGADO')) {
      costoEnvioFinal = parseFloat(formData.costoEnvio) || 0;
    }

    const subTotalAntesDeCredito = finalProducts + costoEnvioFinal;
    const credito = parseFloat(formData.montoCreditoRegalo) || 0;

    let finalPagar = subTotalAntesDeCredito - credito;
    if (finalPagar < 0) finalPagar = 0;

    let totalReporteObsequios = subObsequios + credito;

    setFormData(prev => ({
      ...prev,
      montoPago: prev.esRegalo ? '0' : (prev.esAbono ? prev.montoPago : finalPagar.toFixed(2)),
      montoObsequios: prev.esRegalo ? (subTotalAntesDeCredito + subObsequios).toFixed(2) : totalReporteObsequios.toFixed(2),
      moneda: ['ZELLE', 'BINANCE', 'VES', 'USD'].includes(prev.moneda) ? prev.moneda : 'USD',
      tasa: prev.tasa || config?.tasaDia
    }));
  }, [formData.carritoObj, formData.carritoObsequiosObj, formData.descuentoPorcentaje, formData.montoCreditoRegalo, formData.tipoDespacho, formData.pagoEnvio, formData.costoEnvio, config?.tasaDia, catalogo, globalDiscountPercent, formData.esRegalo, formData.esAbono, formData.preciosPersonalizados]);

  const copiarLinkTienda = () => {
    const linkTienda = `${window.location.origin}${window.location.pathname}#tienda`;
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(linkTienda)
        .then(() => dialogs.alert(`Enlace copiado al portapapeles:\n\n${linkTienda}`, "Enlace Copiado"))
        .catch(() => dialogs.alert("Copia manual:\n" + linkTienda, "Enlace"));
    } else {
      dialogs.alert("Copia manual:\n" + linkTienda, "Enlace");
    }
  };

  const analizarConGemini = async () => {
    if (!textoCrudo.trim()) return dialogs.alert("Pega el mensaje de WhatsApp del cliente primero.", "Mensaje Vacío");
    if (!WORKER_GEMINI_URL) return dialogs.alert("La URL del Worker de Gemini no está configurada.", "Error de Entorno");

    setAnalizando(true);
    try {
      const llavesCatalogo = catalogo.flatMap(c => c.productos.flatMap(p => p.presentaciones.map(pres => `${p.nombre}|${pres}`))).join(', ');

      const prompt = `Analiza este pedido de WhatsApp y extrae los datos en JSON.
      REGLAS ESTRICTAS:
      1. REFERENCIAS MÚLTIPLES: Si el texto tiene varios pagos/referencias (ej. T0275, T2389...), DEBES unirlos todos en el campo "referencia" separando cada uno y mostrando su monto.
      2. DIRECCIÓN: Si el cliente envía un código de agencia (Ej. "1307000 - MRW"), inclúyelo al principio del campo "direccion".
      3. MONTO TOTAL: En "montoPago", coloca la suma total de la venta o el total global indicado.
      4. MONEDA: Debe ser estrictamente "USD", "VES", "ZELLE" o "BINANCE".
      5. PAGO ENVÍO: "COD" o "PAGADO". Por defecto usa "COD".
      6. TIPO DE ENVÍO: Si dice "MercadoLibre", esMercadoLibre=true. 
      7. TIPO DESPACHO: "Delivery", "Tienda" o "Nacional".
      8. ORIGEN: Extrae el origen si aparece.
      9. ASESORA: Extrae el nombre de la asesora si aparece.
      carrito: mapea cantidades exactas a estas llaves válidas: [${llavesCatalogo}].`;

      const res = await fetch(WORKER_GEMINI_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt + `\n\nTexto:\n${textoCrudo}` }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                clienteNombre: { type: "STRING" }, clienteCedula: { type: "STRING" }, clienteTelefono: { type: "STRING" },
                courier: { type: "STRING" }, pagoEnvio: { type: "STRING" }, direccion: { type: "STRING" }, montoPago: { type: "STRING" }, moneda: { type: "STRING" }, referencia: { type: "STRING" }, asesora: { type: "STRING" }, productosCrudos: { type: "STRING" }, tasa: { type: "STRING" }, esMercadoLibre: { type: "BOOLEAN" }, tipoDespacho: { type: "STRING" },
                carrito: { type: "ARRAY", items: { type: "OBJECT", properties: { llave: { type: "STRING" }, cantidad: { type: "INTEGER" } } } }
              }
            }
          }
        })
      });
      const resultData = await res.json();
      if (resultData?.candidates?.[0]?.content?.parts?.[0]?.text) {
        const result = JSON.parse(resultData.candidates[0].content.parts[0].text);
        let nuevoCarritoObj = {}; let txtFormat = result.productosCrudos || '';
        if (result.carrito && result.carrito.length > 0) {
          const lineas = [];
          result.carrito.forEach(item => {
            if (item.llave && item.cantidad) { nuevoCarritoObj[item.llave] = item.cantidad; lineas.push(`- ${item.cantidad}x ${item.llave.replace('|', ' ')}`); }
          });
          if (lineas.length > 0) txtFormat = lineas.join('\n');
        }
        let monedaSanitizada = result.moneda;
        if (typeof monedaSanitizada === 'string') {
          const m = monedaSanitizada.toUpperCase();
          if (m.includes('ZELLE')) monedaSanitizada = 'ZELLE';
          else if (m.includes('BINANCE') || m.includes('USDT')) monedaSanitizada = 'BINANCE';
          else if (m.includes('BS') || m.includes('VES') || m.includes('BOL')) monedaSanitizada = 'VES';
          else monedaSanitizada = 'USD';
        } else {
          monedaSanitizada = 'USD';
        }
        setFormData(prev => ({
          ...prev,
          ...result,
          tasa: result.tasa || prev.tasa,
          moneda: Object.keys(nuevoCarritoObj).length > 0 && !['ZELLE', 'BINANCE'].includes(monedaSanitizada) ? 'USD' : monedaSanitizada,
          esMercadoLibre: result.esMercadoLibre || false,
          pagoEnvio: result.pagoEnvio || 'COD',
          tipoDespacho: result.tipoDespacho && ['Nacional', 'Tienda', 'Delivery'].includes(result.tipoDespacho) ? result.tipoDespacho : prev.tipoDespacho,
          productos: txtFormat || prev.productos,
          carritoObj: Object.keys(nuevoCarritoObj).length > 0 ? nuevoCarritoObj : prev.carritoObj
        }));
      }
    } catch (e) { console.error(e); dialogs.alert("Error comunicando con la IA. Ingresa manual.", "Error"); } finally { setAnalizando(false); }
  };

  const eliminarDelCarrito = (itemKey, esObsequio = false) => {
    setFormData(prev => {
      const targetObj = esObsequio ? { ...(prev.carritoObsequiosObj || {}) } : { ...(prev.carritoObj || {}) };
      delete targetObj[itemKey];

      const nuevosPreciosPersonalizados = { ...(prev.preciosPersonalizados || {}) };
      if (!esObsequio) delete nuevosPreciosPersonalizados[itemKey];

      let nuevoTexto = "";

      const currentVentas = esObsequio ? prev.carritoObj : targetObj;
      if (currentVentas) {
        Object.entries(currentVentas).forEach(([key, qty]) => nuevoTexto += `- ${qty}x ${key.replace('|', ' ')}\n`);
      }

      const currentObsequios = esObsequio ? targetObj : prev.carritoObsequiosObj;
      if (currentObsequios) {
        Object.entries(currentObsequios).forEach(([key, qty]) => nuevoTexto += `- ${qty}x ${key.replace('|', ' ')} (OBSEQUIO)\n`);
      }

      return {
        ...prev,
        [esObsequio ? 'carritoObsequiosObj' : 'carritoObj']: targetObj,
        preciosPersonalizados: nuevosPreciosPersonalizados,
        productos: nuevoTexto.trim()
      };
    });
  };

  const cargarPedidoParaEditar = (pedido) => {
    setFormData({
      tipoDespacho: pedido.tipoDespacho || 'Nacional',
      costoEnvio: pedido.costoEnvio?.toString() || '0',
      retiroNombre: pedido.retiroNombre || '',
      retiroCedula: pedido.retiroCedula || '',
      retiroTelefono: pedido.retiroTelefono || '',
      deliveryFecha: pedido.deliveryFecha || getLocalToday(),
      deliveryHora: pedido.deliveryHora || '',
      clienteNombre: pedido.clienteNombre, clienteCedula: pedido.clienteCedula, clienteTelefono: pedido.clienteTelefono, courier: pedido.courier || '', pagoEnvio: pedido.pagoEnvio || 'COD', origenPedido: pedido.origenPedido || '', direccion: pedido.direccion,
      productos: typeof pedido.productos === 'string' ? pedido.productos : JSON.stringify(pedido.productos),
      carritoObj: pedido.carritoObj,
      carritoObsequiosObj: pedido.carritoObsequiosObj || null,
      montoCreditoRegaloUsd: pedido.montoCreditoRegaloUsd?.toString() || '',
      asesora: pedido.asesora, referencia: pedido.referencia, moneda: pedido.moneda || 'USD',
      montoPago: pedido.monto?.toString() || '0', tasa: pedido.tasaAplicada?.toString() || config.tasaDia, esMercadoLibre: pedido.esMercadoLibre || false, linkGuiaML: pedido.linkGuiaML || '', esRegalo: pedido.esRegalo || false, descuentoPorcentaje: pedido.descuentoPorcentaje?.toString() || '0', pagoAdicional: '', refAdicional: '',
      numeroControlML: pedido.numeroControlML || '', notaVentas: pedido.notaVentas || '',
      esConsignacion: pedido.esConsignacion || false,
      esAbono: pedido.esAbono || false,
      preciosPersonalizados: pedido.preciosPersonalizados || {}
    });
    setEditId(pedido.id);
    setPedidoDevuelto(pedido);
    setVista('nuevo');
  };

  const cancelarEdicion = () => {
    setFormData(defaultForm);
    setEditId(null);
    setPedidoDevuelto(null);
    setZonaDeliveryVenta(null);
    setCotizacionOrigenId(null);
  };

  const cargarCotizacionEnVenta = ({
    carritoObj,
    preciosPersonalizados,
    productos,
    descuentoPorcentaje,
    tipoEnvio,
    agenciaEnvio,
    costoEnvio,
    zonaDelivery,
    cliente,
    cotizacionId
  }) => {
    const base = editId ? defaultForm : formData;
    const envioNum = parseFloat(costoEnvio) || 0;
    const tipoClienteRaw = cliente?.tipoDespacho === 'Entrega en tienda'
      ? 'Tienda'
      : cliente?.tipoDespacho;
    const tipoClienteValido = ['Nacional', 'Tienda', 'Delivery'].includes(tipoClienteRaw)
      ? tipoClienteRaw
      : null;

    const nuevoTipoDespacho =
      tipoEnvio === 'delivery'
        ? 'Delivery'
        : tipoEnvio === 'nacional'
          ? 'Nacional'
          : (tipoClienteValido || base.tipoDespacho);

    const clienteDir = cliente ? limpiarCampoContacto(cliente.direccion, ['No especificada']) : '';
    const clienteCi = cliente ? limpiarCampoContacto(cliente.cedula, ['S/N']) : '';
    const clienteTlf = cliente ? limpiarCampoContacto(cliente.telefono, ['S/N']) : '';

    setEditId(null);
    setPedidoDevuelto(null);
    setZonaDeliveryVenta(tipoEnvio === 'delivery' ? (zonaDelivery || null) : null);
    setCotizacionOrigenId(cotizacionId || null);
    setFormData({
      ...base,
      esAbono: false,
      asesora: base.asesora || perfil?.nombre || '',
      tasa: config?.tasaDia || base.tasa || '1',
      tipoDespacho: nuevoTipoDespacho,
      courier:
        (tipoEnvio === 'nacional' && agenciaEnvio)
          ? agenciaEnvio
          : (cliente?.courier || agenciaEnvio || base.courier),
      clienteNombre: cliente?.nombre || base.clienteNombre,
      clienteCedula: clienteCi || base.clienteCedula,
      clienteTelefono: clienteTlf || base.clienteTelefono,
      direccion: clienteDir || base.direccion,
      carritoObj,
      carritoObsequiosObj: null,
      preciosPersonalizados: preciosPersonalizados || {},
      productos,
      descuentoPorcentaje: descuentoPorcentaje || '0',
      costoEnvio: envioNum > 0 ? String(envioNum) : base.costoEnvio,
      pagoEnvio: tipoEnvio === 'nacional' && envioNum > 0 ? 'PAGADO' : base.pagoEnvio,
      moneda: ['ZELLE', 'BINANCE', 'VES', 'USD'].includes(base.moneda) ? base.moneda : 'USD'
    });
    setVista('nuevo');
  };

  const anularPedidoVentas = (pedido) => {
    dialogs.prompt(`Estás a punto de ANULAR y descartar el pedido de ${pedido.clienteNombre}.\n\nEscribe el motivo de la cancelación:`, async (motivo) => {
      if (!motivo) return;
      try {
        await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), {
          status: 'Anulado',
          motivoAnulacion: `Cancelado por Ventas: ${motivo}`,
          anuladoPor: perfil.nombre,
          fechaAnulacion: Date.now(),
          montoUsd: 0, montoVes: 0,
          notasAuditoria: [...(pedido.notasAuditoria || []), { fecha: Date.now(), texto: `ORDEN ANULADA POR VENTAS: ${motivo}`, autor: perfil.nombre }]
        });
        loggear('PEDIDO_ANULADO_VENTAS', `Ventas anuló el pedido de ${pedido.clienteNombre} por: ${motivo}`);
        dialogs.alert("El pedido ha sido anulado y descartado exitosamente.", "Completado");
      } catch (e) {
        console.error(e);
        dialogs.alert("Error al intentar anular el pedido.");
      }
    }, "Cancelar Pedido");
  };

  const handleFileUploadML = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!URL_GOOGLE_SCRIPT) return dialogs.alert("El sistema de subida no está configurado.");
    setSubiendoML(true);
    try {
      let base64Data;
      let mimeType = file.type;
      if (mimeType === 'application/pdf') {
        base64Data = await fileToBase64(file);
      } else {
        base64Data = await compressImage(file, 1000, 0.8);
      }
      const response = await fetch(URL_GOOGLE_SCRIPT, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          tokenSecreto: import.meta.env.VITE_UPLOAD_TOKEN,
          fileName: `GuiaML_${Date.now()}.${mimeType === 'application/pdf' ? 'pdf' : 'jpg'}`,
          mimeType: mimeType,
          data: base64Data
        })
      });
      const result = await response.json();
      if (result.url) setFormData({ ...formData, linkGuiaML: result.url });
      setSubiendoML(false);
    } catch (error) {
      console.error(error);
      dialogs.alert("Error subiendo el archivo. Revisa tu conexión.", "Fallo de Red");
      setSubiendoML(false);
    }
  };

  const handleSeleccionarCliente = (cliente) => {
    setFormData(prev => ({
      ...prev,
      clienteNombre: cliente.nombre,
      clienteCedula: cliente.cedula || prev.clienteCedula,
      clienteTelefono: cliente.telefono || prev.clienteTelefono,
      direccion: cliente.direccion || prev.direccion,
      courier: cliente.courier || prev.courier
    }));
    setMostrarSugerencias(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!tasaActualizadaHoy && !editId) return dialogs.alert("NO puedes registrar ventas nuevas porque la Tasa del Día no ha sido actualizada hoy por Administración.", "Tasa Desactualizada");

    const hayVentas = formData.carritoObj && Object.keys(formData.carritoObj).length > 0;
    const hayObsequios = formData.carritoObsequiosObj && Object.keys(formData.carritoObsequiosObj).length > 0;

    // Si no es un abono puro, exigimos productos en el carrito
    if (!formData.esAbono && !hayVentas && !hayObsequios) return dialogs.alert("Debes seleccionar productos o obsequios del Catálogo.", "Carrito Vacío");
    if (!formData.origenPedido) return dialogs.alert("Por favor selecciona de dónde viene el pedido.", "Falta Origen");

    if (formData.tipoDespacho === 'Nacional' && !formData.courier) return dialogs.alert("Por favor selecciona la Empresa de Envío.", "Falta Agencia");
    if (formData.tipoDespacho === 'Tienda') {
      if (!formData.retiroNombre || !formData.retiroCedula || !formData.retiroTelefono) return dialogs.alert("Debes completar los datos de la persona que retira en tienda.", "Datos Incompletos");
    }
    if (formData.tipoDespacho === 'Delivery') {
      if (!formData.deliveryFecha || !formData.deliveryHora) return dialogs.alert("Debes completar la fecha y hora requerida para el Delivery.", "Datos Incompletos");
    }

    if (!formData.tasa || parseFloat(formData.tasa) <= 0) return dialogs.alert("Por favor ingresa la tasa de cambio aplicada.", "Datos Faltantes");
    if (!formData.moneda) return dialogs.alert("Por favor selecciona la moneda de pago.", "Falta Moneda");

    if (formData.esMercadoLibre && !formData.linkGuiaML) return dialogs.alert("Si es un envío de MercadoLibre, debes adjuntar el PDF o Imagen de la guía antes de procesar.", "Falta Guía ML");

    // Si es abono a consignación sin productos, salta validaciones de stock directo a guardar
    if (formData.esAbono) {
      procesarVenta('Pendiente');
      return;
    }

    const boosterKeys = ["Booster de Hidratacion|Unidad", "Booster de Reparacion|Unidad", "Booster de Nutricion|Unidad", "Booster Profesional|Unidad"];
    let sinStock = false;
    let itemsFaltantes = [];
    let extraConcentrados = 0;

    const tipoInventario = formData.tipoDespacho === 'Nacional' ? 'envios' : 'recepcion';
    const nombreAlmacen = formData.tipoDespacho === 'Nacional' ? 'Envíos' : 'Recepción';

    const carritoTotal = { ...(formData.carritoObj || {}) };
    if (formData.carritoObsequiosObj) {
      Object.entries(formData.carritoObsequiosObj).forEach(([key, qty]) => {
        carritoTotal[key] = (carritoTotal[key] || 0) + qty;
      });
    }

    Object.entries(carritoTotal).forEach(([key, qty]) => {
      let maxDisp = typeof stock[key] === 'object' ? (stock[key][tipoInventario] || 0) : (stock[key] || 0);
      if (qty > maxDisp) {
        sinStock = true;
        itemsFaltantes.push(key.replace('|', ' '));
      }
      if (boosterKeys.includes(key)) {
        extraConcentrados += qty;
      }
    });

    if (extraConcentrados > 0) {
      const qtyConcentradosActual = carritoTotal["Concentrado|Unidad"] || 0;
      const faltantes = Math.max(0, extraConcentrados - qtyConcentradosActual);
      const totalConcentradosNecesarios = qtyConcentradosActual + faltantes;
      // Si usuario puso 1 concentrado + 1 booster = pide solo 1 concentrado ✅

      const dispConcentrado = typeof stock["Concentrado|Unidad"] === 'object'
        ? (stock["Concentrado|Unidad"][tipoInventario] || 0)
        : (stock["Concentrado|Unidad"] || 0);

      if (totalConcentradosNecesarios > dispConcentrado) {
        sinStock = true;
        if (!itemsFaltantes.some(i => i.includes("Concentrado"))) {
          itemsFaltantes.push(`Concentrado (Requiere ${totalConcentradosNecesarios} total por los Boosters)`);
        }
      }
    }

    if (sinStock) {
      const confirmarFuerza = window.confirm(
        `Falta stock en el almacén de ${nombreAlmacen} para:\n\n${itemsFaltantes.join('\n')}\n\n¿Deseas montar el pedido de todas formas (se enviará en NEGATIVO para validación)?\n\n• Pulsa ACEPTAR para enviarlo a CV.\n• Pulsa CANCELAR para guardarlo en la Lista de Espera.`
      );

      if (confirmarFuerza) {
        procesarVenta('Pendiente');
      } else {
        procesarVenta('En Espera (Sin Stock)');
      }
      return;
    }
    procesarVenta('Pendiente');
  };

  const procesarVenta = async (finalStatus) => {
    setEnviando(true);
    let montoNum = parseFloat(formData.montoPago) || 0;
    const tasa = parseFloat(formData.tasa) || 1;
    let descuento = parseFloat(formData.descuentoPorcentaje) || 0;
    let costoEnvioFinal = parseFloat(formData.costoEnvio) || 0;
    let creditoRegalo = parseFloat(formData.montoCreditoRegalo) || 0;

    let pagoExtUsd = 0;
    if (editId && pedidoDevuelto?.faltanteUsd > 0 && formData.pagoAdicional) {
      let extra = parseFloat(formData.pagoAdicional) || 0;
      pagoExtUsd = formData.moneda === 'VES' ? extra / tasa : extra;
      montoNum += extra;
    }
    let calculo = { usd: 0, ves: 0 };
    if (formData.moneda === 'ZELLE' || formData.moneda === 'BINANCE') {
      calculo.usd = montoNum;
      calculo.ves = 0;
    } else if (formData.moneda === 'USD') {
      calculo.usd = montoNum;
      calculo.ves = montoNum * tasa;
    } else {
      calculo.ves = montoNum;
      calculo.usd = tasa > 0 ? montoNum / tasa : 0;
    }

    let finalCarrito = { ...formData.carritoObj };
    let finalCarritoObsequios = { ...formData.carritoObsequiosObj };
    let finalProductosText = formData.productos || '';

    let countBoosters = 0;
    const boosterKeys = ["Booster de Hidratacion|Unidad", "Booster de Reparacion|Unidad", "Booster de Nutricion|Unidad", "Booster Profesional|Unidad"];

    Object.entries(finalCarrito).forEach(([key, qty]) => { if (boosterKeys.includes(key)) countBoosters += qty; });
    Object.entries(finalCarritoObsequios).forEach(([key, qty]) => { if (boosterKeys.includes(key)) countBoosters += qty; });

    if (countBoosters > 0) {
      const concentradosActuales = finalCarrito["Concentrado|Unidad"] || 0;
      if (concentradosActuales < countBoosters) {
        const faltantes = countBoosters - concentradosActuales;
        finalCarrito["Concentrado|Unidad"] = countBoosters;
        if (!finalProductosText.includes("Concentrado (Unidad)")) {
          finalProductosText += `\n- ${faltantes}x Concentrado (Unidad) [Auto]`;
        }
      }
    }

    const getVeneziaTime = () => {
      const now = new Date();
      return new Date(now.toLocaleString("en-US", { timeZone: "America/Caracas" }));
    };
    const targetDate = getVeneziaTime();
    const hora = targetDate.getHours();
    const minutos = targetDate.getMinutes();
    const currentDay = targetDate.getDay();

    let fechaDespachoObj = new Date(targetDate);
    let outDeliveryFecha = formData.deliveryFecha;

    if (formData.tipoDespacho === 'Nacional') {
      const isPastCutoff = hora > 12 || (hora === 12 && minutos >= 30);
      let daysToAdd = 0;
      if (currentDay === 5 && isPastCutoff) daysToAdd = 3;
      else if (currentDay === 6) daysToAdd = 2;
      else if (currentDay === 0) daysToAdd = 1;
      else if (isPastCutoff) daysToAdd = 1;
      fechaDespachoObj.setDate(fechaDespachoObj.getDate() + daysToAdd);
    } else {
      let baseDate = formData.tipoDespacho === 'Delivery' && formData.deliveryFecha ? new Date(formData.deliveryFecha + "T12:00:00") : new Date(targetDate);
      let moveToMonday = false;

      if (baseDate.getDay() === 6 || baseDate.getDay() === 0) moveToMonday = true;
      if (hora >= 17) moveToMonday = true;

      if (moveToMonday) {
        let d = new Date(targetDate);
        let day = d.getDay();
        let daysToMonday = day === 0 ? 1 : 8 - day;
        d.setDate(d.getDate() + daysToMonday);
        fechaDespachoObj = d;

        if (formData.tipoDespacho === 'Delivery') {
          const ndd = String(fechaDespachoObj.getDate()).padStart(2, '0');
          const nmm = String(fechaDespachoObj.getMonth() + 1).padStart(2, '0');
          const nyyyy = fechaDespachoObj.getFullYear();
          outDeliveryFecha = `${nyyyy}-${nmm}-${ndd}`;
        }
      } else {
        fechaDespachoObj = baseDate;
      }
    }

    const dd = String(fechaDespachoObj.getDate()).padStart(2, '0');
    const mm = String(fechaDespachoObj.getMonth() + 1).padStart(2, '0');
    const yyyy = fechaDespachoObj.getFullYear();
    const fechaDespachoStr = `${dd}/${mm}/${yyyy}`;

    try {
      // Cálculo del valor de productos base para el cálculo de saldos pendientes en consignación
      let subVentasCalculadas = 0;
      if (formData.carritoObj) {
        Object.entries(formData.carritoObj).forEach(([key, qty]) => {
          if (formData.preciosPersonalizados?.[key]) {
            subVentasCalculadas += (parseFloat(formData.preciosPersonalizados[key]) * qty);
          } else {
            const [n, p] = key.split('|');
            catalogo.forEach(cat => cat.productos.forEach(prod => { if (prod.nombre === n) { const i = prod.presentaciones.indexOf(p); if (i >= 0 && prod.precios) subVentasCalculadas += (prod.precios[i] * qty); } }));
          }
        });
      }
      const totalProductosConDescuentos = (subVentasCalculadas * (1 - globalDiscountPercent / 100)) * (1 - descuento / 100);
      const totalOrdenUsd = formData.esAbono ? 0 : (totalProductosConDescuentos + costoEnvioFinal - creditoRegalo);

      let dataAEnviar = {
        ...formData,
        deliveryFecha: outDeliveryFecha,
        zonaDelivery: formData.tipoDespacho === 'Delivery' ? (zonaDeliveryVenta?.nombre || formData.zonaDelivery || '') : '',
        costoEnvio: costoEnvioFinal,
        productos: formData.esAbono ? '💸 ABONO A CONSIGNACIÓN (PAGO SIN PRODUCTOS)' : finalProductosText,
        carritoObj: formData.esAbono ? {} : finalCarrito,
        carritoObsequiosObj: formData.esAbono ? {} : finalCarritoObsequios,
        montoObsequiosUsd: formData.esAbono ? 0 : parseFloat(formData.montoObsequios) || 0,
        montoCreditoRegaloUsd: creditoRegalo,
        monto: montoNum,
        montoUsd: calculo.usd,
        montoVes: calculo.ves,
        tasaAplicada: tasa,
        status: finalStatus,
        descuentoPorcentaje: descuento,

        // Metadatos guardados para consignaciones y saldos
        saldoPendiente: formData.esConsignacion ? Math.max(0, totalOrdenUsd - calculo.usd).toFixed(2) : 0,
        totalOrdenOriginalUsd: totalOrdenUsd.toFixed(2)
      };

      if (editId) {
        dataAEnviar.motivoRechazo = '';
        dataAEnviar.faltanteUsd = 0;
        if (globalDiscountPercent > 0) dataAEnviar.descuentoGlobalAplicado = globalDiscountPercent;
        if (formData.refAdicional) {
          dataAEnviar.referencia = `${formData.referencia} | EXTRA: ${formData.refAdicional}`;
          dataAEnviar.pagoAdicionalUsd = pagoExtUsd;
        }
        await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', editId), dataAEnviar);
        loggear('PEDIDO_CORREGIDO', `Corregido pedido de ${formData.clienteNombre}`);
        dialogs.alert(`Actualizado con éxito.`, "Aviso");
      } else {
        await addDoc(collection(db, 'artifacts', appId, 'public', 'data', 'pedidos'), {
          ...dataAEnviar,
          auditado: false,
          fechaCreacion: Date.now(),
          fechaDespacho: fechaDespachoStr,
          esPublico: false,
          descuentoGlobalAplicado: globalDiscountPercent
        });
        loggear('PEDIDO_CREADO', `${formData.esAbono ? 'ABONO' : formData.esConsignacion ? 'CONSIGNACION' : 'VENTA'} [${formData.tipoDespacho}]: ${formData.clienteNombre} ($${calculo.usd.toFixed(2)})`);
        dialogs.alert(formData.esAbono ? 'Abono enviado a administración para su validación.' : (finalStatus === 'Pendiente' ? `Orden registrada con éxito. Entrega pautada: ${fechaDespachoStr}` : `Guardado en Lista de Espera.`), "Aviso");
      }

      if (cotizacionOrigenId) {
        eliminarBorradorCotizacion(cotizacionOrigenId);
        setBorradoresRefreshKey((k) => k + 1);
      }
      cancelarEdicion();
      setVista('historial');
      setTextoCrudo('');
    } catch (e) { console.error(e); dialogs.alert("Error de guardado.", "Error"); }
    setEnviando(false);
  };

  const enviarWhatsApp = (pedido) => {
    const saludo = pedido.courier
      ? `Hola ${pedido.clienteNombre}, tu pedido Bluher ha sido enviado por *${pedido.courier}*.`
      : `Hola ${pedido.clienteNombre},`;

    const lineas = [
      saludo,
      '',
      pedido.guia ? `*Guía:* ${pedido.guia}` : null,
      pedido.linkGuia ? `Recibo: ${pedido.linkGuia}` : null,
      (pedido.guia || pedido.linkGuia) ? '' : null,
      '📦✨*Tu envío ya fue realizado*',
      '📲Por favor, mantente *pendiente del teléfono y en la dirección de entrega.*',
      '',
      '⚠️Si la transportadora devuelve el paquete por no atender, el costo de reenvío lo asume el cliente.',
      '',
      '🩵 *¡Gracias por tu compra! Estamos a tu orden para futuros pedidos*🙌🏻',
      'Nos encantaría ver los resultados de tus trabajos✨'
    ].filter((linea) => linea !== null);

    const mensaje = encodeURIComponent(lineas.join('\n'));
    let cleanPhone = String(pedido.clienteTelefono || '').replace(/\D/g, '');

    if (cleanPhone.startsWith('0')) {
      cleanPhone = cleanPhone.substring(1);
    }
    if (!cleanPhone.startsWith('58')) {
      cleanPhone = '58' + cleanPhone;
    }
    window.open(`https://wa.me/${cleanPhone}?text=${mensaje}`, '_blank');
  };

  return (
    <div className="bg-white dark:bg-[#102034] p-4 md:p-6 rounded-xl border border-[#C3C6D1]/75 dark:border-[#26364A] shadow-card transition-colors">
      <div className="flex flex-wrap items-center gap-1.5 mb-6 border-b border-[#C3C6D1]/70 dark:border-[#26364A] overflow-x-auto">
        {puedeCrear && (
          <button
            type="button"
            onClick={() => { setVista('nuevo'); if (editId) cancelarEdicion(); }}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${
              vista === 'nuevo'
                ? 'border-[#003366] dark:border-[#93CCFF] text-[#003366] dark:text-[#93CCFF]'
                : 'border-transparent text-[#43474F] dark:text-slate-400 hover:text-[#0B1C30] dark:hover:text-slate-200'
            }`}
          >
            <ShoppingCart size={16} /> {editId ? 'Corrigiendo Pedido' : 'Nuevo Pedido'}
          </button>
        )}

        {puedeCrear && (
          <button
            type="button"
            onClick={() => setVista('cotizacion')}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${
              vista === 'cotizacion'
                ? 'border-[#006C4A] dark:border-[#68DBA9] text-[#006C4A] dark:text-[#68DBA9]'
                : 'border-transparent text-[#43474F] dark:text-slate-400 hover:text-[#006C4A] dark:hover:text-[#68DBA9]'
            }`}
          >
            <Calculator size={16} /> Cotización Rápida
          </button>
        )}

        <button
          type="button"
          onClick={() => setVista('historial')}
          className={`flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${
            vista === 'historial'
              ? 'border-[#003366] dark:border-[#93CCFF] text-[#003366] dark:text-[#93CCFF]'
              : 'border-transparent text-[#43474F] dark:text-slate-400 hover:text-[#0B1C30] dark:hover:text-slate-200'
          }`}
        >
          <ClipboardList size={16} /> Historial
        </button>

        {puedeCrear && (
          <button
            type="button"
            onClick={() => setVista('espera')}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${
              vista === 'espera'
                ? 'border-[#904D00] dark:border-[#FFB77D] text-[#904D00] dark:text-[#FFB77D]'
                : 'border-transparent text-[#43474F] dark:text-slate-400 hover:text-[#904D00] dark:hover:text-[#FFB77D]'
            }`}
          >
            <Clock size={16} /> Espera
            {enEspera.length > 0 && (
              <span className="font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded-full bg-[#FFDCC3] text-[#2F1500] dark:bg-[#6E3900] dark:text-[#FFDCC3]">
                {enEspera.length}
              </span>
            )}
          </button>
        )}

        {puedeCrear && pedidosRechazados.length > 0 && (
          <button
            type="button"
            onClick={() => setVista('rechazados')}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${
              vista === 'rechazados'
                ? 'border-[#BF0715] dark:border-[#FFB4AB] text-[#BF0715] dark:text-[#FFB4AB]'
                : 'border-transparent text-[#BF0715]/80 dark:text-[#FFB4AB]/80 hover:text-[#BF0715]'
            }`}
          >
            <AlertTriangle size={16} /> Rechazados
            <span className="font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded-full bg-[#BF0715] text-white">
              {pedidosRechazados.length}
            </span>
          </button>
        )}

        {puedeCrear && (
          <button
            type="button"
            onClick={() => setVista('web')}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${
              vista === 'web'
                ? 'border-[#006398] dark:border-[#93CCFF] text-[#006398] dark:text-[#93CCFF]'
                : 'border-transparent text-[#43474F] dark:text-slate-400 hover:text-[#006398]'
            }`}
          >
            <Store size={16} /> Pedidos Web
            {pedidosWeb.length > 0 && (
              <span className="font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded-full bg-[#CCE5FF] text-[#001D31] dark:bg-[#004B73] dark:text-[#CCE5FF]">
                {pedidosWeb.length}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={copiarLinkTienda}
          className="ml-auto mb-1.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C3C6D1] dark:border-[#26364A] bg-[#EFF4FF] dark:bg-[#0B1C30] text-xs font-semibold text-[#003366] dark:text-[#93CCFF] hover:bg-[#DCE9FF] dark:hover:bg-[#1B2B3F] transition-colors whitespace-nowrap"
        >
          <Link size={14} /> Copiar Link Tienda
        </button>
      </div>

      {/* Recordatorio de Lunes para seguimiento de cobranza */}
      {esLunes && (
        <div className="mb-6 bg-amber-50 border-l-4 border-amber-500 text-amber-900 p-4 rounded-xl shadow-sm font-bold flex items-center gap-3 animate-fade-in">
          <ClipboardList size={24} className="text-amber-600 shrink-0" />
          <div>
            <span className="block text-xs font-black uppercase tracking-wider text-amber-700">📌 Seguimiento de Lunes</span>
            Recordatorio para el equipo de ventas: Por favor revisar el historial de consignaciones para gestión de cobro y saldos pendientes.
          </div>
        </div>
      )}

      {!tasaActualizadaHoy && vista === 'nuevo' && !editId && puedeCrear && (
        <div className="mb-6 bg-red-100 border-l-4 border-red-500 text-red-700 p-4 rounded-xl shadow-sm font-bold flex items-center gap-3">
          <AlertTriangle size={24} className="shrink-0" />
          <div>
            ATENCIÓN: La tasa del día no ha sido actualizada.
            <span className="block text-xs font-normal">Puedes preparar el pedido pero no podrás enviarlo hasta que Administración actualice la tasa.</span>
          </div>
        </div>
      )}
      {isGlobalDiscountActive && vista === 'nuevo' && puedeCrear && (
        <div className="mb-6 bg-gradient-to-r from-emerald-500 to-teal-500 text-white p-4 rounded-xl shadow-md font-bold flex items-center justify-between gap-3 animate-pulse">
          <div className="flex items-center gap-3">
            <Percent size={24} />
            <div>
              <div>Campaña del {globalDiscountPercent}% activada por Administración.</div>
              <div className="text-xs opacity-90 font-medium">Los precios del sistema ya incluyen esta rebaja automáticamente.</div>
            </div>
          </div>
        </div>
      )}
      {puedeCrear && cotizacionMontada && (
        <div className={vista === 'cotizacion' ? '' : 'hidden'}>
          <Suspense fallback={<ViewSkeleton label="Cargando Cotización Rápida..." />}>
            <CotizacionRapida
              catalogo={catalogo}
              stock={stock}
              config={config}
              zonasDelivery={zonasDelivery}
              perfil={perfil}
              loggear={loggear}
              pedidos={pedidos}
              db={db}
              appId={appId}
              tasaActualizadaHoy={tasaActualizadaHoy}
              isGlobalDiscountActive={isGlobalDiscountActive}
              globalDiscountPercent={globalDiscountPercent}
              dialogs={dialogs}
              onPasarAVenta={cargarCotizacionEnVenta}
              onPedidosHistoricosEncontrados={onPedidosHistoricosEncontrados}
              borradoresRefreshKey={borradoresRefreshKey}
            />
          </Suspense>
        </div>
      )}
      {vista === 'nuevo' && puedeCrear && (
        <div className="animate-in fade-in duration-300">
          {editId && pedidoDevuelto?.status === 'Rechazado' && (
            <div className="mb-8 bg-red-50 dark:bg-red-900/20 border-l-4 border-red-500 p-5 rounded-r-xl shadow-sm">
              <div className="flex gap-4">
                <div className="p-2 bg-red-100 dark:bg-red-900/50 rounded-full text-red-600 dark:text-red-400 shrink-0 h-max"><AlertTriangle size={20} /></div>
                <div className="flex-1">
                  <h3 className="text-red-800 dark:text-red-300 font-bold text-lg">Administración Devolvió la Orden</h3>
                  <p className="text-red-700 dark:text-red-200 text-sm mt-1"><strong>Motivo:</strong> {pedidoDevuelto.motivoRechazo}</p>

                  {pedidoDevuelto.faltanteUsd > 0 && (
                    <div className="mt-4 bg-white dark:bg-slate-800 p-4 rounded-xl border border-red-200 dark:border-red-800">
                      <div className="text-sm font-bold text-red-600 dark:text-red-400 mb-3">⚠️ Dinero Faltante Detectado: ${pedidoDevuelto.faltanteUsd.toFixed(2)} USD</div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <Input label="Monto adicional pagado" type="number" step="0.01" value={formData.pagoAdicional || ''} onChange={e => setFormData({ ...formData, pagoAdicional: e.target.value })} placeholder="Ej: 5.50" />
                        <Input label="Referencia del pago adicional" type="text" value={formData.refAdicional || ''} onChange={e => setFormData({ ...formData, refAdicional: e.target.value })} placeholder="Ref: 4321..." />
                      </div>
                    </div>
                  )}
                  <button type="button" onClick={cancelarEdicion} className="text-xs font-bold text-red-600 dark:text-red-400 hover:text-red-800 mt-4 underline transition-colors">Cancelar corrección</button>
                </div>
              </div>
            </div>
          )}
          {!editId && (
            <div className="mb-6 bg-[#EFF4FF] dark:bg-[#0B1C30] p-4 md:p-5 rounded-xl border border-[#006398]/30 dark:border-[#26364A] shadow-card">
              <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
                <h3 className="font-display text-[#003366] dark:text-[#93CCFF] font-bold text-sm flex items-center gap-2">
                  <span className="p-1.5 rounded-lg bg-[#003366] dark:bg-[#006398] text-white">
                    <Sparkles size={15} />
                  </span>
                  Asistente de IA Bluher — Autocompletar Pedido
                </h3>
                <span className="text-[11px] font-medium text-[#43474F] dark:text-slate-400">
                  Pega el mensaje de WhatsApp y extrae cliente, dirección, courier y pago
                </span>
              </div>
              <div className="flex flex-col md:flex-row gap-3">
                <textarea
                  className="flex-1 p-3 border border-[#C3C6D1] dark:border-[#26364A] rounded-lg text-sm resize-none focus:ring-2 focus:ring-[#006398]/20 focus:border-[#006398] dark:focus:border-[#93CCFF] outline-none transition-all bg-white dark:bg-[#102034] text-[#0B1C30] dark:text-[#D3E4FE] placeholder:text-slate-400"
                  rows={2}
                  placeholder="Pega aquí el mensaje del cliente (WhatsApp)..."
                  value={textoCrudo}
                  onChange={(e) => setTextoCrudo(e.target.value)}
                />

                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setTextoCrudo('')}
                    disabled={analizando || !textoCrudo}
                    className="bg-white dark:bg-[#102034] hover:bg-slate-100 dark:hover:bg-[#1B2B3F] text-[#43474F] dark:text-slate-300 border border-[#C3C6D1] dark:border-[#26364A] font-semibold py-2.5 px-3.5 rounded-lg text-xs disabled:opacity-45 transition-all flex items-center justify-center"
                  >
                    Limpiar
                  </button>
                  <button
                    type="button"
                    onClick={analizarConGemini}
                    disabled={analizando || !textoCrudo}
                    className="bg-[#001E40] hover:bg-[#003366] dark:bg-[#006398] dark:hover:bg-[#0284C7] text-white font-semibold py-2.5 px-5 rounded-lg shadow-sm disabled:opacity-45 transition-all flex items-center justify-center gap-2 min-w-[155px] text-xs"
                  >
                    {analizando ? <Loader2 className="animate-spin" size={16} /> : <><Sparkles size={15} /> Autocompletar</>}
                  </button>
                </div>
              </div>
            </div>
          )}
          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-6">

            <Input
              label="Nombre de Asesora"
              name="asesora"
              value={formData.asesora}
              onChange={(e) => {
                let val = e.target.value.replace(/\s/g, '');
                if (val.length > 0) {
                  val = val.charAt(0).toUpperCase() + val.slice(1).toLowerCase();
                }
                setFormData({ ...formData, asesora: val });
              }}
              required
            />

            <div className="flex flex-col">
              <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5 ml-2 transition-colors">Origen del Pedido</label>
              <select name="origenPedido" value={formData.origenPedido} onChange={(e) => setFormData({ ...formData, origenPedido: e.target.value })} required className="p-3.5 border-2 border-slate-100 dark:border-slate-700 rounded-2xl bg-slate-50 dark:bg-slate-900 outline-none focus:border-sky-500 transition-all font-bold text-slate-700 dark:text-slate-200 shadow-sm">
                <option value="" disabled>Seleccionar origen...</option>
                <option value="CLIENTE NUEVO">CLIENTE NUEVO</option>
                <option value="CADENITA DIA MADRE">PROMOCIONES</option>
                <option value="CADENITA 15% DESCUENTO">15% DESCUENTO</option>
                <option value="CADENITA 30% DESCUENTO">30% DESCUENTO</option>
                <option value="PAUTA">PAUTA</option>
                <option value="PAGINA WEB">PAGINA WEB</option>
                <option value="RECOMPRA">RECOMPRA</option>
                <option value="GARANTIA">GARANTIA</option>
              </select>
            </div>

            {/* Nuevo selector de Tipo de Operación (Venta, Consignación o Abono) */}
            <div className="flex flex-col md:col-span-2">
              <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5 ml-2 transition-colors">Tipo de Operación Comercial</label>
              <select
                value={formData.esAbono ? 'abono' : formData.esConsignacion ? 'consignacion' : 'venta'}
                onChange={(e) => {
                  const val = e.target.value;
                  setFormData(prev => ({
                    ...prev,
                    esConsignacion: val === 'consignacion',
                    esAbono: val === 'abono',
                    carritoObj: val === 'abono' ? null : prev.carritoObj,
                    carritoObsequiosObj: val === 'abono' ? null : prev.carritoObsequiosObj,
                    productos: val === 'abono' ? '' : prev.productos,
                    preciosPersonalizados: val === 'abono' ? {} : prev.preciosPersonalizados
                  }));
                }}
                className="p-3.5 border-2 border-sky-200 dark:border-slate-700 rounded-2xl bg-slate-50 dark:bg-slate-900 outline-none focus:border-sky-500 transition-all font-black uppercase text-sm text-sky-800 dark:text-sky-300 shadow-sm"
              >
                <option value="venta">🛒 Venta Regular Estándar</option>
                <option value="consignacion">📦 Pedido bajo Consignación</option>
                <option value="abono">💸 Registrar Abono / Pago (Sin Productos)</option>
              </select>
            </div>

            <div className="flex flex-col md:col-span-2 mt-2 pt-4 border-t border-slate-100 dark:border-slate-700">
              <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 mb-2 ml-2 transition-colors">Tipo de Despacho</label>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {['Nacional', 'Tienda', 'Delivery'].map(t => (
                  <button type="button" key={t} onClick={() => setFormData({ ...formData, tipoDespacho: t })}
                    className={`p-4 rounded-xl font-black uppercase tracking-wider text-sm border-2 transition-all flex items-center justify-center gap-2 ${formData.tipoDespacho === t ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300 shadow-sm' : 'border-slate-200 text-slate-400 dark:border-slate-700 hover:border-sky-200 dark:hover:border-sky-800'}`}>
                    {t === 'Nacional' ? <Truck size={18} /> : t === 'Tienda' ? <StoreIcon size={18} /> : <Bike size={18} />}
                    {t === 'Nacional' ? 'Envío Nacional' : t === 'Tienda' ? 'Entrega en Tienda' : 'Delivery'}
                  </button>
                ))}
              </div>
            </div>

            {formData.tipoDespacho === 'Nacional' && (
              <>
                <div className="flex flex-col">
                  <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5 ml-2 transition-colors">Empresa de Envío</label>
                  <select name="courier" value={formData.courier} onChange={(e) => setFormData({ ...formData, courier: e.target.value })} className={`p-3.5 border-2 rounded-2xl bg-slate-50 dark:bg-slate-900 outline-none focus:border-sky-500 transition-all font-bold cursor-pointer shadow-sm ${!formData.courier ? 'border-amber-300 text-slate-400' : 'border-slate-100 dark:border-slate-700 text-slate-700 dark:text-slate-200'}`}>
                    <option value="" disabled>Seleccionar...</option> <option value="ZOOM">ZOOM</option> <option value="MRW">MRW</option> <option value="Tealca">Tealca</option> <option value="Domesa">Domesa</option>
                  </select>
                </div>
                <div className="flex flex-col">
                  <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5 ml-2 transition-colors">Modalidad de Envío</label>
                  <select name="pagoEnvio" value={formData.pagoEnvio} onChange={(e) => setFormData({ ...formData, pagoEnvio: e.target.value })} className="p-3.5 border-2 rounded-2xl bg-slate-50 dark:bg-slate-900 outline-none focus:border-sky-500 transition-all font-bold cursor-pointer shadow-sm border-slate-100 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                    <option value="COD">Cobro en Destino (COD)</option>
                    <option value="PAGADO">{String(formData.courier || '').toUpperCase().includes('TEALCA') ? 'Envío Pagado (Tealca: Envío a Crédito)' : 'Envío Pagado'}</option>
                  </select>
                  {esTealcaEnvioCredito(formData) && (
                    <span className="text-[10px] font-black text-emerald-700 dark:text-emerald-400 mt-1.5 ml-2">
                      Aliado Tealca: la guía saldrá como ENVÍO A CRÉDITO · RIF {RIF_EMPRESA_TEALCA}
                    </span>
                  )}
                </div>
              </>
            )}

            {formData.tipoDespacho === 'Tienda' && (
              <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 dark:bg-slate-900/50 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-inner">

                <div className="md:col-span-3 flex justify-between items-center border-b border-slate-200 dark:border-slate-700 pb-2 mb-1">
                  <h4 className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400 flex items-center gap-1"><StoreIcon size={14} /> Datos de quien retira</h4>
                  <label className="flex items-center gap-2 cursor-pointer bg-white dark:bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 shadow-sm transition-colors hover:bg-sky-50 dark:hover:bg-sky-900/30">
                    <input
                      type="checkbox"
                      checked={mismoClienteRetira}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setMismoClienteRetira(checked);
                        if (checked) {
                          setFormData(prev => ({
                            ...prev,
                            retiroNombre: prev.clienteNombre,
                            retiroCedula: prev.clienteCedula,
                            retiroTelefono: prev.clienteTelefono
                          }));
                        } else {
                          setFormData(prev => ({
                            ...prev,
                            retiroNombre: '',
                            retiroCedula: '',
                            retiroTelefono: ''
                          }));
                        }
                      }}
                      className="w-4 h-4 accent-sky-600 cursor-pointer rounded"
                    />
                    <span className="text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-widest">El mismo cliente retira</span>
                  </label>
                </div>

                <Input label="Nombre y Apellido" value={formData.retiroNombre} onChange={e => setFormData({ ...formData, retiroNombre: e.target.value })} placeholder="Ej: Maria Perez" disabled={mismoClienteRetira} />
                <Input label="Cédula" value={formData.retiroCedula} onChange={e => setFormData({ ...formData, retiroCedula: e.target.value })} placeholder="Ej: 12345678" disabled={mismoClienteRetira} />
                <Input label="Teléfono" value={formData.retiroTelefono} onChange={e => setFormData({ ...formData, retiroTelefono: e.target.value })} placeholder="Ej: 04141234567" disabled={mismoClienteRetira} />
              </div>
            )}

            {formData.tipoDespacho === 'Delivery' && (
              <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-900/50 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-inner">
                <h4 className="md:col-span-2 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400 flex items-center gap-1"><Bike size={14} /> Programación de Delivery</h4>
                <Input label="Fecha Programada" type="date" value={formData.deliveryFecha} onChange={e => setFormData({ ...formData, deliveryFecha: e.target.value })} />
                <Input label="Hora Requerida" type="time" value={formData.deliveryHora} onChange={e => setFormData({ ...formData, deliveryHora: e.target.value })} />
                <div className="md:col-span-2 bg-fuchsia-50/70 dark:bg-fuchsia-950/20 p-4 rounded-xl border border-fuchsia-200 dark:border-fuchsia-800/70">
                  <SelectorZonaDelivery
                    zonas={zonasDelivery}
                    zonaSeleccionada={zonaDeliveryVenta}
                    costoEnvio={formData.costoEnvio}
                    onSeleccionarZona={(z) => {
                      setZonaDeliveryVenta(z);
                      setFormData(prev => ({ ...prev, costoEnvio: String(z.precio) }));
                    }}
                    onLimpiarZona={() => setZonaDeliveryVenta(null)}
                    onCambiarCostoManual={(val) => {
                      setZonaDeliveryVenta(null);
                      setFormData(prev => ({ ...prev, costoEnvio: val }));
                    }}
                    esAdmin={esAdmin}
                    perfil={perfil}
                    db={db}
                    appId={appId}
                    loggear={loggear}
                    dialogs={dialogs}
                  />
                  <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 mt-2 ml-1 uppercase tracking-wide">
                    Este monto se sumará automáticamente al Total a Pagar de la orden.
                  </p>
                </div>
              </div>
            )}

            {(formData.tipoDespacho === 'Nacional' && formData.pagoEnvio === 'PAGADO') && (
              <div className="md:col-span-2 bg-emerald-50 dark:bg-emerald-900/20 p-4 rounded-xl border border-emerald-200 dark:border-emerald-800">
                <Input label="Costo del Envío Nacional Pagado ($)" type="number" step="0.01" value={formData.costoEnvio} onChange={e => setFormData({ ...formData, costoEnvio: e.target.value })} placeholder="Ej: 5.00" />
                <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 mt-1.5 ml-2 uppercase tracking-wide">Este monto se sumará automáticamente al Total a Pagar de la orden.</p>
              </div>
            )}

            <div className="flex flex-col relative md:col-span-1">
              <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5 ml-2 transition-colors">Nombre del Cliente</label>
              <input
                type="text"
                value={formData.clienteNombre}
                onChange={(e) => {
                  setFormData({ ...formData, clienteNombre: e.target.value });
                  setMostrarSugerencias(true);
                }}
                onFocus={() => setMostrarSugerencias(true)}
                onBlur={() => setTimeout(() => setMostrarSugerencias(false), 200)}
                className="w-full p-3.5 border-2 border-slate-100 dark:border-slate-700 rounded-2xl bg-slate-50 dark:bg-slate-900 outline-none focus:border-sky-500 transition-all font-bold text-slate-700 dark:text-slate-200 shadow-sm"
                required
              />
              {mostrarSugerencias && formData.clienteNombre && (
                <div className="absolute z-10 top-[76px] left-0 w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                  {clientesUnicos.filter(c => c.nombre.toLowerCase().includes(formData.clienteNombre.toLowerCase())).slice(0, 5).map(c => (
                    <div key={c.nombre} onClick={() => handleSeleccionarCliente(c)} className="p-3 hover:bg-sky-50 dark:hover:bg-sky-900/30 cursor-pointer border-b border-slate-100 dark:border-slate-700 last:border-0 transition-colors">
                      <div className="font-bold text-sm text-slate-800 dark:text-slate-200">{c.nombre}</div>
                      <div className="text-xs text-slate-500">{c.cedula} • {c.telefono}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Input label="Cédula/RIF" name="clienteCedula" value={formData.clienteCedula} onChange={(e) => setFormData({ ...formData, clienteCedula: e.target.value })} required />

            <div className="md:col-span-2">
              <Input label="Teléfono (Ej: 4141234567, sin el 0)" name="clienteTelefono" value={formData.clienteTelefono} onChange={(e) => setFormData({ ...formData, clienteTelefono: e.target.value })} required placeholder="Ej: 4141234567" />
              <p className="text-[10px] text-slate-400 mt-1 ml-2 font-bold italic">NOTA: Ingresa el número sin el 0 inicial (Ej. 4141234567). El sistema le agregará el +58 automáticamente.</p>
            </div>

            <div className="md:col-span-2 flex flex-wrap items-center gap-6 mt-2 mb-2">
              {formData.tipoDespacho === 'Nacional' && (
                <div className="flex items-center gap-3">
                  <input type="checkbox" id="ml-check" checked={formData.esMercadoLibre} onChange={(e) => setFormData({ ...formData, esMercadoLibre: e.target.checked })} className="w-5 h-5 accent-sky-600 cursor-pointer rounded" />
                  <label htmlFor="ml-check" className="text-sm font-bold text-slate-700 dark:text-slate-300 cursor-pointer uppercase tracking-wider">Envío MercadoLibre</label>
                </div>
              )}

              {formData.esMercadoLibre && formData.tipoDespacho === 'Nacional' && (
                <div className="animate-in fade-in slide-in-from-top-2 ml-8 mb-2 flex flex-col md:flex-row gap-4 w-full">
                  <div className="w-full md:w-1/2">
                    <Input label="N° de Control ML (Opcional)" value={formData.numeroControlML || ''} onChange={(e) => setFormData({ ...formData, numeroControlML: e.target.value })} placeholder="Ej: 102938475" />
                  </div>
                  <label className={`flex items-center justify-center gap-2 p-3 border-2 border-dashed rounded-xl cursor-pointer transition-colors font-bold text-xs w-full md:w-1/2 mt-1 md:mt-0 h-max self-end ${formData.linkGuiaML ? 'border-emerald-500 text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20' : 'border-sky-300 dark:border-sky-700 text-sky-600 hover:border-sky-50 dark:hover:bg-sky-900/20'}`}>
                    {subiendoML ? <Loader2 size={16} className="animate-spin" /> : (formData.linkGuiaML ? <CheckCircle size={16} /> : <FileType size={16} />)}
                    {formData.linkGuiaML ? 'Archivo Cargado y Listo' : 'Adjuntar Guía PDF o Imagen'}
                    <input type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFileUploadML} disabled={subiendoML} />
                  </label>
                </div>
              )}
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  id="regalo-check"
                  checked={formData.esRegalo}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setFormData(prev => ({
                      ...prev,
                      esRegalo: checked,
                      montoPago: checked ? '0' : prev.montoPago,
                      referencia: checked ? 'MUESTRA / OBSEQUIO VIP' : ''
                    }))
                  }}
                  className="w-5 h-5 accent-purple-600 cursor-pointer rounded"
                />
                <label htmlFor="regalo-check" className="text-sm font-bold text-purple-700 dark:text-purple-400 cursor-pointer uppercase tracking-wider flex items-center gap-1"><Gift size={16} /> Es Regalo / Obsequio VIP TOTAL</label>
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5 ml-2 transition-colors block">Dirección de Envío / Destino</label>
              <textarea name="direccion" value={formData.direccion} onChange={(e) => setFormData({ ...formData, direccion: e.target.value })} required rows={2} className="w-full p-3.5 border-2 border-slate-100 dark:border-slate-700 rounded-2xl bg-slate-50 dark:bg-slate-900 outline-none focus:border-sky-500 transition-all font-bold text-slate-700 dark:text-slate-200 shadow-sm"></textarea>
            </div>

            <div className="md:col-span-2 mt-2">
              <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5 ml-2 block">Nota del Pedido (Opcional)</label>
              <textarea name="notaVentas" value={formData.notaVentas} onChange={(e) => setFormData({ ...formData, notaVentas: e.target.value })} rows={2} placeholder="Observación adicional para administración o despacho..." className="w-full p-3.5 border-2 border-slate-100 dark:border-slate-700 rounded-2xl bg-slate-50 dark:bg-slate-900 outline-none focus:border-sky-500 transition-all font-bold text-slate-700 dark:text-slate-200 shadow-sm"></textarea>
            </div>

            {/* Ocultar bloque del carrito si es puramente un registro de pago/abono */}
            {!formData.esAbono && (
              <div className="md:col-span-2 bg-slate-50 dark:bg-slate-900/50 p-6 rounded-3xl border-2 border-slate-100 dark:border-slate-700">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 gap-4">
                  <label className="font-black text-slate-800 dark:text-white flex items-center gap-2 uppercase tracking-tighter text-sm"><Package className="text-sky-600" /> Carrito de la Orden</label>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => { setModoCatalogo('venta'); setIsCatalogOpen(true); }} className="text-xs font-black bg-sky-600 hover:bg-sky-700 text-white px-4 py-2 rounded-xl flex items-center gap-1 shadow-md transition-colors"><Search size={14} /> Añadir Venta</button>
                    <button type="button" onClick={() => { setModoCatalogo('regalo'); setIsCatalogOpen(true); }} className="text-xs font-black bg-purple-600 hover:bg-purple-700 text-white px-4 py-2 rounded-xl flex items-center gap-1 shadow-md transition-colors"><Gift size={14} /> Añadir Obsequio</button>
                  </div>
                </div>

                <div className="space-y-2">
                  {formData.carritoObj && Object.entries(formData.carritoObj).map(([key, qty]) => (
                    <div key={`venta-${key}`} className="flex flex-col gap-2 bg-white dark:bg-slate-800 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
                      <div className="flex justify-between items-center">
                        <div className="text-sm font-bold dark:text-slate-200">
                          <span className="text-sky-600 dark:text-sky-400 mr-2">{qty}x</span> {key.replace('|', ' ')}
                        </div>
                        <button type="button" onClick={() => eliminarDelCarrito(key, false)} className="text-red-400 hover:text-red-600"><XCircle size={18} /></button>
                      </div>

                      {/* Control temporal para editar el precio del distribuidor/producto */}
                      <div className="flex items-center gap-2 mt-1 bg-slate-50 dark:bg-slate-900/50 p-2 rounded-lg border border-slate-100 dark:border-slate-700/50 w-max">
                        <DollarSign size={12} className="text-sky-600" />
                        <span className="text-[10px] uppercase font-black text-slate-500">Precio Especial ($):</span>
                        <input
                          type="number"
                          step="0.01"
                          placeholder="Catálogo"
                          value={formData.preciosPersonalizados?.[key] || ''}
                          onChange={(e) => {
                            const pNew = e.target.value;
                            setFormData(prev => ({
                              ...prev,
                              preciosPersonalizados: {
                                ...(prev.preciosPersonalizados || {}),
                                [key]: pNew
                              }
                            }));
                          }}
                          className="w-20 p-1 border rounded-md text-xs font-bold text-center bg-white dark:bg-slate-800 focus:border-sky-500 text-slate-700 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  ))}

                  {formData.carritoObsequiosObj && Object.entries(formData.carritoObsequiosObj).map(([key, qty]) => (
                    <div key={`obs-${key}`} className="flex justify-between items-center bg-purple-50 dark:bg-purple-900/20 p-3 rounded-xl border border-purple-200 dark:border-purple-800 shadow-sm">
                      <div className="text-sm font-bold text-purple-800 dark:text-purple-300">
                        <span className="text-purple-600 dark:text-purple-400 mr-2">{qty}x</span> {key.replace('|', ' ')}
                        <span className="ml-2 text-[9px] font-black uppercase tracking-widest bg-purple-200 dark:bg-purple-800 px-1.5 py-0.5 rounded text-purple-700 dark:text-purple-300">Obsequio</span>
                      </div>
                      <button type="button" onClick={() => eliminarDelCarrito(key, true)} className="text-red-400 hover:text-red-600"><XCircle size={18} /></button>
                    </div>
                  ))}

                  {(!formData.carritoObj || Object.keys(formData.carritoObj).length === 0) && (!formData.carritoObsequiosObj || Object.keys(formData.carritoObsequiosObj).length === 0) && (
                    <div className="text-center p-8 text-slate-400 font-bold border-2 border-dashed dark:border-slate-700 rounded-xl">El carrito está vacío. Añade productos o obsequios.</div>
                  )}
                </div>
              </div>
            )}

            <div className={`md:col-span-2 p-5 md:p-6 rounded-xl border grid grid-cols-1 md:grid-cols-4 gap-5 transition-colors ${formData.esRegalo ? 'bg-purple-950/30 border-purple-500/60 text-purple-200' : 'bg-[#001E40] dark:bg-[#0B1C30] border-[#003366] dark:border-[#26364A] text-white'}`}>
              <div className="flex flex-col"><InputDark mono disabled={['ZELLE', 'BINANCE'].includes(formData.moneda)} type="number" step="0.01" label="Tasa Aplicada (Bs/$)" value={formData.tasa} onChange={(e) => setFormData({ ...formData, tasa: e.target.value })} required placeholder="Ej: 45.20" /></div>
              <div className="flex flex-col">
                <label className="text-[11px] font-semibold uppercase tracking-wide text-sky-200/80 mb-1.5 ml-0.5 transition-colors">Moneda de Pago</label>
                <select value={formData.moneda} onChange={(e) => setFormData({ ...formData, moneda: e.target.value })} required className={`px-3 py-2.5 text-sm border rounded-lg bg-[#00264D] dark:bg-[#102034] outline-none focus:border-sky-400 transition-colors font-semibold cursor-pointer ${!formData.moneda ? 'border-amber-400 text-sky-200/60' : 'border-sky-700/60 dark:border-[#26364A] text-white'}`}>
                  <option value="" disabled>Seleccionar...</option>
                  <option value="USD">Dólares (Efectivo / Panamá)</option>
                  <option value="ZELLE">Zelle (USD Directo)</option>
                  <option value="BINANCE">Binance (USDT Directo)</option>
                  <option value="VES">Bolívares (Pago Móvil / Transf)</option>
                </select>
              </div>
              <div className="flex flex-col relative">
                <InputDark mono type="number" step="0.01" label={formData.esAbono ? "Monto del Abono / Pago" : "Monto Recibido Inicial"} value={formData.montoPago} onChange={(e) => setFormData({ ...formData, montoPago: e.target.value })} required placeholder="Ej: 30.50" />

                {formData.tasa && formData.montoPago && formData.moneda && (
                  <span className="text-[11px] font-mono tabular-nums text-sky-300 font-semibold mt-1.5 ml-0.5">
                    {formData.moneda === 'ZELLE'
                      ? 'Pago directo vía Zelle (Sin Bs)'
                      : formData.moneda === 'BINANCE'
                        ? 'Pago directo vía Binance / USDT (Sin Bs)'
                        : formData.moneda === 'USD'
                          ? `Equivale: Bs. ${((parseFloat(formData.montoPago) || 0) * parseFloat(formData.tasa)).toFixed(2)}`
                          : `Equivale: $${((parseFloat(formData.montoPago) || 0) / parseFloat(formData.tasa)).toFixed(2)}`
                    }
                  </span>
                )}
              </div>
              <InputDark label="Referencia / Banco" value={formData.referencia} onChange={(e) => setFormData({ ...formData, referencia: e.target.value })} required placeholder="Ej. 1234 Banesco" />

              {!formData.esRegalo && !formData.esAbono && (
                <div className="md:col-span-4 mt-1 border-t border-white/10 pt-5 grid grid-cols-1 md:grid-cols-2 gap-5">
                  <InputDark mono type="number" step="0.01" label="Añadir Descuento Asesor (%)" value={formData.descuentoPorcentaje} onChange={(e) => setFormData({ ...formData, descuentoPorcentaje: e.target.value })} placeholder="Ej: 5" />
                  <InputDark mono type="number" step="0.01" label="Crédito / Monto Regalo a Favor ($)" value={formData.montoCreditoRegalo} onChange={(e) => setFormData({ ...formData, montoCreditoRegalo: e.target.value })} placeholder="Ej: 20.00" />
                </div>
              )}
            </div>

            <div className="md:col-span-2 mt-2">
              <button type="submit" disabled={enviando || (!tasaActualizadaHoy && !editId)} className={`w-full text-white font-display font-bold py-3.5 rounded-xl shadow-md flex justify-center items-center gap-2.5 text-base transition-all ${editId ? 'bg-[#904D00] hover:bg-[#7A4000]' : 'bg-[#001E40] hover:bg-[#003366] dark:bg-[#006398] dark:hover:bg-[#0284C7]'} disabled:bg-slate-400 dark:disabled:bg-slate-700`}>
                {enviando ? <Loader2 className="animate-spin" size={20} /> : <><CheckCircle size={20} /> {editId ? 'Actualizar y Reenviar Pedido' : (formData.esAbono ? 'Registrar Abono a Consignación' : 'Procesar Orden de Venta')}</>}
              </button>
            </div>
          </form>
        </div>
      )}
      {vista === 'historial' && (
        <div className="animate-in fade-in space-y-6">

          <div className="bg-slate-50 dark:bg-slate-900/40 p-5 lg:p-8 rounded-3xl border border-slate-200 dark:border-slate-800 flex flex-col xl:flex-row gap-6 items-center justify-between shadow-sm">

            <div className="w-full xl:w-1/3">
              <div className="relative">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={20} />
                <input
                  type="text"
                  placeholder="Buscar por cliente..."
                  className="w-full pl-12 pr-4 py-3.5 border-2 border-slate-200 dark:border-slate-700 rounded-2xl bg-white dark:bg-slate-800 text-sm font-bold outline-none focus:border-sky-500 transition-all shadow-sm text-slate-700 dark:text-slate-200"
                  value={busquedaCliente}
                  onChange={(e) => setBusquedaCliente(e.target.value)}
                />
              </div>
            </div>

            <div className="w-full xl:w-2/3 flex flex-wrap md:flex-nowrap gap-4 justify-end">

              <div className="flex flex-col flex-1 min-w-[120px]">
                <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 ml-2 mb-1.5 tracking-wider">Tipo Envío</label>
                <select value={filtroTipoDespacho} onChange={e => setFiltroTipoDespacho(e.target.value)} className="w-full p-3.5 border-2 border-slate-200 dark:border-slate-700 rounded-2xl bg-white dark:bg-slate-800 font-bold outline-none focus:border-sky-500 text-sm transition-all shadow-sm text-slate-700 dark:text-slate-200 cursor-pointer">
                  <option value="Todos">Todos</option>
                  <option value="Nacional">Nacional</option>
                  <option value="Delivery">Delivery</option>
                  <option value="Tienda">Tienda</option>
                </select>
              </div>

              <div className="flex flex-col flex-1 min-w-[120px]">
                <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 ml-2 mb-1.5 tracking-wider">Asesora</label>
                <select value={filtroAsesora} onChange={e => setFiltroAsesora(e.target.value)} className="w-full p-3.5 border-2 border-slate-200 dark:border-slate-700 rounded-2xl bg-white dark:bg-slate-800 font-bold outline-none focus:border-sky-500 text-sm transition-all shadow-sm text-slate-700 dark:text-slate-200 cursor-pointer">
                  {asesorasUnicas.map(a => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>

              <div className="flex flex-col flex-1 min-w-[130px]">
                <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 ml-2 mb-1.5 tracking-wider">Fecha</label>
                <input type="date" value={fechaHistorial} onChange={e => setFechaHistorial(e.target.value)} className="w-full p-3.5 border-2 border-slate-200 dark:border-slate-700 rounded-2xl bg-white dark:bg-slate-800 font-bold outline-none focus:border-sky-500 text-sm transition-all shadow-sm text-slate-700 dark:text-slate-200 cursor-pointer" />
              </div>

              <div className="flex flex-col flex-1 min-w-[120px]">
                <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 ml-2 mb-1.5 tracking-wider">Estatus</label>
                <select value={filtroStatus} onChange={e => setFiltroStatus(e.target.value)} className="w-full p-3.5 border-2 border-slate-200 dark:border-slate-700 rounded-2xl bg-white dark:bg-slate-800 font-bold outline-none focus:border-sky-500 text-sm transition-all shadow-sm text-slate-700 dark:text-slate-200 cursor-pointer">
                  <option value="Todos">Todos</option>
                  <option value="Pendiente">Pendientes</option>
                  <option value="Validados">Validados</option>
                  <option value="Despachado">Despachados</option>
                  <option value="Anulado">Anulados</option>
                </select>
              </div>

            </div>
          </div>

          <div className="rounded-xl border border-slate-100 dark:border-slate-700 shadow-sm overflow-hidden bg-white dark:bg-slate-800/20">
            <div className="hidden lg:grid lg:grid-cols-12 gap-6 p-4 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 border-b dark:border-slate-700 text-sm">
              <div className="lg:col-span-4 font-bold tracking-wide pl-8">Cliente y Fecha</div>
              <div className="lg:col-span-3 font-bold tracking-wide">Pago</div>
              <div className="lg:col-span-2 font-bold tracking-wide">Estatus</div>
              {puedeCrear && <div className="lg:col-span-3 font-bold tracking-wide text-right">Acciones</div>}
            </div>

            <div className="flex flex-col divide-y divide-slate-100 dark:divide-slate-700">
              {pedidosHistorialOrganizados.length === 0 ? (
                <div className="p-10 text-center text-slate-400 italic font-bold">No hay ventas que coincidan con la búsqueda.</div>
              ) : (
                ['Nacional', 'Delivery', 'Tienda'].map(tipo => {
                  let pedidosGrupo = pedidosHistorialOrganizados.filter(p => normalizarTipoDespacho(p.tipoDespacho) === tipo);
                  if (pedidosGrupo.length === 0) return null;
                  if (fechaHistorial && ['Delivery', 'Tienda'].includes(tipo)) {
                    pedidosGrupo = [...pedidosGrupo].sort((a, b) => {
                      const numA = numeracionDiaria[a.id] ?? 999999;
                      const numB = numeracionDiaria[b.id] ?? 999999;
                      if (numA !== numB) return numA - numB;
                      return (a.fechaCreacion || 0) - (b.fechaCreacion || 0);
                    });
                  }

                  return (
                    <React.Fragment key={tipo}>
                      <div className="bg-slate-100 dark:bg-slate-800/80 px-6 py-3 border-y border-slate-200 dark:border-slate-700 flex items-center gap-2 font-black uppercase tracking-widest text-slate-600 dark:text-slate-300 text-xs">
                        {tipo === 'Nacional' ? <Truck size={16} className="text-sky-600 dark:text-sky-400" /> : tipo === 'Tienda' ? <StoreIcon size={16} className="text-purple-600 dark:text-purple-400" /> : <Bike size={16} className="text-fuchsia-600 dark:text-fuchsia-400" />}
                        {tipo === 'Nacional' ? 'Envíos Nacionales' : tipo === 'Tienda' ? 'Entregas en Tienda' : 'Deliveries'}
                      </div>

                      {pedidosGrupo.map((p, index) => {
                        const isAnulado = p.status === 'Anulado';

                        return (
                          <div key={p.id} className={`relative flex flex-col lg:grid lg:grid-cols-12 gap-4 lg:gap-6 p-4 md:p-6 hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-colors ${isAnulado ? 'opacity-60 grayscale-[50%]' : ''}`}>

                            <div className={`absolute top-4 lg:top-6 left-2 lg:left-3 text-white w-6 h-6 rounded-full flex items-center justify-center font-black text-xs shadow-sm ${p.tipoDespacho === 'Delivery' ? 'bg-fuchsia-600' : p.tipoDespacho === 'Tienda' ? 'bg-purple-600' : 'bg-[#003366] dark:bg-sky-600'}`}>
                              {numeracionDiaria[p.id] || index + 1}
                            </div>

                            <div className="lg:col-span-4 flex flex-col justify-start pl-8 lg:pl-10">
                              <div className={`font-bold text-slate-800 dark:text-slate-100 text-lg flex items-center gap-2 ${isAnulado ? 'line-through text-slate-400' : ''}`}>
                                {p.clienteNombre}
                                {p.esMercadoLibre && <span className="bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border border-yellow-300">ML</span>}
                                {p.esConsignacion && <span className="bg-amber-100 text-amber-800 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border border-amber-300">Consignación</span>}
                                {p.esAbono && <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border border-emerald-300">Abono Puro</span>}
                              </div>

                              <div className={`text-sm font-semibold text-slate-600 dark:text-slate-300 mt-1 flex items-center flex-wrap gap-2 ${isAnulado ? 'line-through text-slate-400' : ''}`}>
                                📱 {p.clienteTelefono}
                                <span className="text-[10px] bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 flex items-center gap-1">
                                  👤 Asesora: {p.asesora || 'N/A'}
                                </span>
                              </div>
                              <div className={`text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-tight pr-4 ${isAnulado ? 'line-through text-slate-400 opacity-60' : ''}`}>
                                📍 {p.direccion}
                              </div>

                              <div className="text-xs font-black tracking-widest uppercase text-sky-600 dark:text-sky-400 mt-1.5 flex flex-wrap items-center gap-2">
                                {p.tipoDespacho === 'Delivery' ? (
                                  <span className="bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-900/50 dark:text-fuchsia-400 px-1.5 py-0.5 rounded text-[9px] border border-fuchsia-200 dark:border-fuchsia-800 flex items-center gap-1">
                                    <Bike size={10} /> DELIVERY
                                  </span>
                                ) : p.tipoDespacho === 'Tienda' ? (
                                  <span className="bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-400 px-1.5 py-0.5 rounded text-[9px] border border-purple-200 dark:border-purple-800 flex items-center gap-1">
                                    <StoreIcon size={10} /> TIENDA
                                  </span>
                                ) : (
                                  <>
                                    {p.courier}
                                    <span className={`px-1.5 py-0.5 rounded text-[9px] border ${p.pagoEnvio === 'PAGADO' ? 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/50 dark:text-emerald-400' : 'bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-900/50 dark:text-orange-400'}`}>
                                      {esTealcaEnvioCredito(p) ? `ENVÍO A CRÉDITO · ${RIF_EMPRESA_TEALCA}` : (p.pagoEnvio === 'PAGADO' ? 'PAGADO' : 'COD')}
                                    </span>
                                  </>
                                )}

                                {p.origenPedido && (
                                  <span className="bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300 px-1.5 py-0.5 rounded text-[9px] border border-indigo-200 dark:border-indigo-800">
                                    {p.origenPedido}
                                  </span>
                                )}
                              </div>

                              {p.tipoDespacho === 'Tienda' && p.retiroNombre && (
                                <div className="text-[10px] font-bold text-purple-700 dark:text-purple-400 mt-1 flex items-center gap-1 bg-purple-50 dark:bg-purple-900/20 p-1.5 rounded w-max border border-purple-100 dark:border-purple-800/50">
                                  Retira: {p.retiroNombre} - {p.retiroCedula}
                                </div>
                              )}
                              {p.tipoDespacho === 'Delivery' && p.deliveryFecha && (
                                <div className="text-[10px] font-bold text-fuchsia-700 dark:text-fuchsia-400 mt-1 flex items-center gap-1 bg-fuchsia-50 dark:bg-fuchsia-900/20 p-1.5 rounded w-max border border-fuchsia-100 dark:border-fuchsia-800/50">
                                  Pautado: {p.deliveryFecha} a las {p.deliveryHora}
                                </div>
                              )}

                              {p.esMercadoLibre && p.numeroControlML && (
                                <div className="text-[11px] font-bold text-yellow-700 dark:text-yellow-500 mt-1 flex items-center gap-1">
                                  <Package size={12} /> N° Control ML: {p.numeroControlML}
                                </div>
                              )}
                              <div className="text-xs font-semibold text-slate-400 mt-1">
                                {new Date(p.fechaCreacion).toLocaleDateString()} a las {new Date(p.fechaCreacion).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </div>

                              <div className="mt-3 text-[12px] bg-slate-50 dark:bg-slate-900/50 p-3 rounded-lg border border-slate-100 dark:border-slate-700 whitespace-pre-wrap text-slate-600 dark:text-slate-300 font-medium">
                                {typeof p.productos === 'string' ? p.productos : JSON.stringify(p.productos)}
                              </div>

                              {p.notaVentas && (
                                <div className="mt-3 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-400 p-3 rounded-xl text-xs border border-amber-200 dark:border-amber-800/50 flex items-start gap-2 shadow-sm w-full">
                                  <MessageSquare size={16} className="shrink-0 mt-0.5" />
                                  <div className="flex-1 whitespace-pre-wrap font-bold">
                                    <span className="uppercase tracking-widest text-[9px] block mb-0.5 opacity-70">Nota de Ventas:</span>
                                    {p.notaVentas}
                                  </div>
                                </div>
                              )}

                              {(() => {
                                const fotosPaqueteV = obtenerFotosProductosPedido(p);
                                if (!p.linkGuiaML && !p.linkGuia && !p.linkComprobantePago && fotosPaqueteV.length === 0) return null;
                                return (
                                  <div className="flex flex-wrap gap-2 mt-3">

                                    {p.linkComprobantePago && (
                                      <a href={p.linkComprobantePago} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 rounded-lg dark:bg-emerald-900/30 dark:border-emerald-800 dark:text-emerald-400 hover:bg-emerald-100 transition-colors shadow-sm">
                                        <FileText size={14} /> Ver Recibo Pago
                                      </a>
                                    )}

                                    {p.linkGuiaML && (
                                      <a href={p.linkGuiaML} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-[10px] font-bold text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-1.5 rounded-lg dark:bg-sky-900/30 dark:border-sky-800 dark:text-sky-400 hover:bg-sky-100 transition-colors shadow-sm">
                                        <FileText size={14} /> Ver Guía ML
                                      </a>
                                    )}

                                    {p.linkGuia && p.linkGuia.startsWith('http') && !p.linkGuiaML && (
                                      <a href={p.linkGuia} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-1.5 rounded-lg dark:bg-indigo-900/30 dark:border-indigo-800 dark:text-indigo-400 hover:bg-indigo-100 transition-colors shadow-sm">
                                        <FileText size={14} /> Ver Foto Guía
                                      </a>
                                    )}
                                    {fotosPaqueteV.map((fotoUrl, idxFoto) => (
                                      <a key={`${fotoUrl}_${idxFoto}`} href={fotoUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-lg dark:bg-amber-900/30 dark:border-amber-800 dark:text-amber-400 hover:bg-amber-100 transition-colors shadow-sm">
                                        <Package size={14} /> {fotosPaqueteV.length > 1 ? `Ver Paquete #${idxFoto + 1}` : 'Ver Paquete Físico'}
                                      </a>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                            <div className="lg:col-span-3 flex flex-col justify-start mt-2 lg:mt-0">
                              <span className="lg:hidden text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Monto a pagar:</span>
                              {isAnulado ? (
                                <div className="bg-slate-100 dark:bg-slate-800 p-3 rounded-xl border border-slate-300 dark:border-slate-600">
                                  <div className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1 flex items-center gap-1"><Ban size={12} /> ORDEN ANULADA</div>
                                  <div className="font-black text-slate-400 text-lg line-through">${(p.montoUsd || 0).toFixed(2)}</div>
                                  <div className="text-[10px] text-red-500 font-bold mt-1 leading-tight">Motivo: {p.motivoAnulacion}</div>
                                </div>
                              ) : p.esRegalo ? (
                                <div className="bg-purple-50 dark:bg-purple-900/20 p-3 rounded-xl border border-purple-200 dark:border-purple-800/50">
                                  <div className="font-black text-purple-600 dark:text-purple-400 text-sm flex items-center gap-1 mb-1"><Gift size={14} /> REGALO VIP</div>
                                  {p.montoUsd > 0 && <div className="font-black text-purple-800 dark:text-purple-300 text-lg">+ ${p.montoUsd.toFixed(2)}</div>}
                                </div>
                              ) : p.moneda === 'ZELLE' ? (
                                (() => {
                                  const pagoInfoV = p.status !== 'Pendiente' && tieneDesglosePagos(p) ? analizarPagoPedido(p, config?.tasaDia || 1) : null;
                                  return (
                                    <div className="bg-purple-50 dark:bg-purple-900/20 p-3 rounded-xl border border-purple-200 dark:border-purple-800/50">
                                      <div className="text-[10px] font-black text-purple-600 dark:text-purple-400 uppercase tracking-widest mb-1 flex items-center gap-1.5 flex-wrap">
                                        <span>ZELLE</span>
                                        {pagoInfoV && (pagoInfoV.esHibrido || pagoInfoV.metodoPagoCodigo !== 'ZELLE') && (
                                          <span className="bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300 px-1.5 py-0.5 rounded text-[9px]">
                                            {pagoInfoV.metodoPagoLabel}
                                          </span>
                                        )}
                                      </div>
                                      <div className="font-black text-purple-800 dark:text-purple-300 text-xl">${(p.montoUsd || 0).toFixed(2)}</div>
                                    </div>
                                  );
                                })()
                              ) : p.moneda === 'BINANCE' ? (
                                (() => {
                                  const pagoInfoV = p.status !== 'Pendiente' && tieneDesglosePagos(p) ? analizarPagoPedido(p, config?.tasaDia || 1) : null;
                                  return (
                                    <div className="bg-amber-50 dark:bg-amber-900/20 p-3 rounded-xl border border-amber-200 dark:border-amber-800/50">
                                      <div className="text-[10px] font-black text-amber-600 dark:text-amber-400 uppercase tracking-widest mb-1 flex items-center gap-1.5 flex-wrap">
                                        <span>BINANCE (USDT)</span>
                                        {pagoInfoV && (pagoInfoV.esHibrido || pagoInfoV.metodoPagoCodigo !== 'BINANCE') && (
                                          <span className="bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300 px-1.5 py-0.5 rounded text-[9px]">
                                            {pagoInfoV.metodoPagoLabel}
                                          </span>
                                        )}
                                      </div>
                                      <div className="font-black text-amber-800 dark:text-amber-300 text-xl">${(p.montoUsd || 0).toFixed(2)}</div>
                                    </div>
                                  );
                                })()
                              ) : (
                                (() => {
                                  const pagoInfoV = p.status !== 'Pendiente' && tieneDesglosePagos(p) ? analizarPagoPedido(p, config?.tasaDia || 1) : null;
                                  return (
                                    <>
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <div className="font-black text-slate-800 dark:text-slate-100 text-xl">${(p.montoUsd || 0).toFixed(2)}</div>
                                        {pagoInfoV && pagoInfoV.metodoPagoLabel && (
                                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                                            pagoInfoV.esHibrido
                                              ? 'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300'
                                              : 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300'
                                          }`}>
                                            {pagoInfoV.metodoPagoLabel}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] font-semibold text-slate-400 mt-0.5">Tasa: Bs. {p.tasaAplicada || '-'}</div>

                                  {p.costoEnvio > 0 && <div className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 mt-1 uppercase">Incluye Despacho: ${p.costoEnvio}</div>}

                                  {/* Mostrar saldos pendientes si aplica para Consignación */}
                                  {p.esConsignacion && p.saldoPendiente > 0 && (
                                    <div className="text-[11px] font-black text-amber-700 bg-amber-50 border border-amber-200 px-2 py-1 rounded-md mt-1.5 dark:bg-amber-900/30 dark:text-amber-400">
                                      Saldo Pendiente: ${p.saldoPendiente} USD
                                    </div>
                                  )}

                                  {p.montoCreditoRegaloUsd > 0 && (
                                    <div className="text-[10px] font-bold text-sky-600 dark:text-sky-400 mt-1 bg-sky-50 dark:bg-sky-900/30 px-2 py-0.5 rounded border border-sky-200 dark:border-sky-800/50 w-max">
                                      Crédito / Regalo: -${p.montoCreditoRegaloUsd}
                                    </div>
                                  )}

                                  {(p.descuentoPorcentaje > 0 || p.descuentoGlobalAplicado > 0) && (
                                    <div className="flex flex-col gap-1 mt-2 w-max">
                                      {p.descuentoGlobalAplicado > 0 && <span className="text-[10px] font-bold text-pink-600 bg-pink-50 dark:bg-pink-900/30 px-2 py-0.5 rounded border border-pink-200 dark:border-pink-800/50">Campaña: {p.descuentoGlobalAplicado}%</span>}
                                      {p.descuentoPorcentaje > 0 && <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800/50">Asesor: {p.descuentoPorcentaje}%</span>}
                                    </div>
                                  )}
                                    </>
                                  );
                                })()
                              )}
                            </div>
                            <div className="lg:col-span-2 flex flex-col justify-start mt-2 lg:mt-0 items-start">
                              <span className="lg:hidden text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Estado de la orden:</span>
                              <StatusBadge status={p.status} />
                              {p.status === 'Rechazado' && <div className="text-[10px] text-red-600 mt-2 font-bold bg-red-50 dark:bg-red-900/20 p-2 rounded-lg border border-red-100 dark:border-red-800 leading-relaxed w-full">Motivo: {p.motivoRechazo}</div>}
                            </div>
                            {puedeCrear && (
                              <div className="lg:col-span-3 flex flex-row lg:flex-col items-center lg:items-end justify-between lg:justify-start gap-3 mt-4 lg:mt-0 pt-4 lg:pt-0 border-t border-slate-100 dark:border-slate-700 lg:border-none w-full">
                                <div className="flex flex-wrap lg:flex-col gap-2 w-full lg:w-auto items-center lg:items-end">

                                  {(p.status === 'Pendiente' || p.status === 'Rechazado') && (
                                    <>
                                      <button onClick={() => cargarPedidoParaEditar(p)} className="bg-amber-100 text-amber-700 hover:bg-amber-200 dark:bg-amber-900/30 dark:hover:bg-amber-900/50 dark:text-amber-400 text-xs font-bold py-2 px-4 rounded-lg transition-colors shadow-sm w-full lg:w-auto text-center border border-amber-200 dark:border-amber-800">
                                        Corregir / Modificar
                                      </button>
                                      <button onClick={() => anularPedidoVentas(p)} className="bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-900/20 dark:text-red-400 dark:hover:bg-red-900/40 text-xs font-bold py-2 px-4 rounded-lg transition-colors shadow-sm w-full lg:w-auto text-center flex justify-center items-center gap-1.5 border border-red-200 dark:border-red-800/50">
                                        <Ban size={14} /> Descartar
                                      </button>
                                      <button onClick={() => cambiarEstadoPedido(p.id, 'En Espera (Sin Stock)')} className="text-xs text-slate-500 hover:text-amber-500 font-bold underline transition-colors p-2 lg:p-0">
                                        Mover a Espera
                                      </button>
                                    </>
                                  )}
                                  {p.status === 'Despachado' && (
                                    <>
                                      <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">Guía: {p.guia || '-'}</div>
                                      <button onClick={() => enviarWhatsApp(p)} className="bg-[#25D366]/10 text-[#128C7E] dark:text-[#25D366] hover:bg-[#25D366]/20 text-xs font-bold py-2 px-4 rounded-lg flex items-center justify-center gap-1.5 transition-colors w-full lg:w-auto mt-1"><MessageCircle size={16} /> Notificar</button>
                                    </>
                                  )}
                                </div>
                                {p.auditado && p.status !== 'Anulado' && <span className="text-emerald-600 font-bold text-[10px] flex items-center justify-end gap-1 mt-1 uppercase tracking-widest w-full lg:w-auto"><ShieldCheck size={14} /> Auditado</span>}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </React.Fragment>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}
      {vista === 'rechazados' && puedeCrear && (
        <div className="animate-in fade-in space-y-4">
          <div className="bg-red-50 dark:bg-red-900/10 border-l-4 border-red-500 p-4 rounded-r-xl flex items-start gap-3">
            <AlertTriangle size={20} className="text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-black text-red-800 dark:text-red-300 text-sm uppercase tracking-wider mb-0.5">Pedidos Devueltos por Administración</div>
              <div className="text-xs text-red-700 dark:text-red-200 font-medium">Estos pedidos fueron revisados y devueltos con un motivo. Corrígelos y reenvíalos, o descártalos si no proceden.</div>
            </div>
          </div>
          <div className="space-y-4">
            {pedidosRechazados.map(p => (
              <div key={p.id} className="bg-white dark:bg-slate-800 border-2 border-red-200 dark:border-red-800/60 p-5 rounded-2xl shadow-sm flex flex-col md:flex-row justify-between items-start gap-4">
                <div className="flex-1 w-full">
                  <div className="flex items-center gap-3 mb-2">
                    <div className="font-black text-slate-800 dark:text-slate-100 text-lg">{p.clienteNombre}</div>
                    <span className="text-[10px] font-black bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400 px-2 py-0.5 rounded border border-red-200 dark:border-red-700 uppercase tracking-widest">Rechazado</span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mb-2">
                    Pedido del {new Date(p.fechaCreacion).toLocaleDateString()} · Asesora: {p.asesora || 'N/A'}
                  </div>
                  <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-3 mb-3">
                    <div className="text-[10px] font-black text-red-600 dark:text-red-400 uppercase tracking-widest mb-1">⚠️ Motivo del rechazo:</div>
                    <div className="text-sm font-bold text-red-800 dark:text-red-200">{p.motivoRechazo || 'Sin motivo especificado'}</div>
                    {p.faltanteUsd > 0 && (
                      <div className="mt-1 text-xs font-bold text-red-600 dark:text-red-400">💸 Faltante detectado: ${p.faltanteUsd?.toFixed(2)} USD</div>
                    )}
                  </div>
                  <div className="text-[12px] bg-slate-50 dark:bg-slate-900/50 p-3 rounded-lg border border-slate-100 dark:border-slate-700 whitespace-pre-wrap text-slate-600 dark:text-slate-300 font-medium">
                    {typeof p.productos === 'string' ? p.productos : JSON.stringify(p.productos)}
                  </div>
                </div>
                <div className="flex flex-col gap-2 shrink-0 w-full md:w-auto">
                  <button onClick={() => cargarPedidoParaEditar(p)} className="bg-amber-500 hover:bg-amber-600 text-white px-5 py-2.5 rounded-xl font-black text-xs shadow hover:shadow-md transition-all flex items-center justify-center gap-1.5 w-full"><ShoppingCart size={14} /> Corregir y Reenviar</button>
                  <button onClick={() => anularPedidoVentas(p)} className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 hover:bg-red-100 px-5 py-2.5 rounded-xl text-xs font-bold transition-colors border border-red-200 dark:border-red-800 w-full flex items-center justify-center gap-1.5"><Ban size={14} /> Descartar Definitivamente</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {vista === 'espera' && puedeCrear && (
        <div className="animate-in fade-in bg-amber-50 dark:bg-amber-900/10 p-6 rounded-xl border border-amber-200 dark:border-amber-800">
          <h3 className="font-bold text-amber-800 dark:text-amber-500 mb-4 flex items-center gap-2"><Clock /> Clientes en Espera (Sin Stock)</h3>
          {enEspera.length === 0 ? <p className="text-sm text-amber-600 dark:text-amber-400">No hay pedidos en lista de espera.</p> : (
            <div className="space-y-4">
              {enEspera.map(p => (
                <div key={p.id} className="bg-white dark:bg-slate-800 p-5 rounded-2xl shadow-sm border border-amber-100 dark:border-slate-700 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 transition-colors">
                  <div className="flex-1 w-full">
                    <div className="font-bold text-lg">{p.clienteNombre}</div>
                    <div className="text-xs opacity-60 mb-2">Desde {new Date(p.fechaCreacion).toLocaleDateString()}</div>
                    <div className="text-[12px] bg-slate-50 dark:bg-slate-900/50 p-3 rounded-lg border border-slate-100 dark:border-slate-700 whitespace-pre-wrap text-slate-600 dark:text-slate-300 font-medium">
                      {typeof p.productos === 'string' ? p.productos : JSON.stringify(p.productos)}
                    </div>
                    {p.notaVentas && (
                      <div className="mt-3 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-400 p-3 rounded-xl text-xs border border-amber-200 dark:border-amber-800/50 flex items-start gap-2 shadow-sm w-full">
                        <MessageSquare size={16} className="shrink-0 mt-0.5" />
                        <div className="flex-1 whitespace-pre-wrap font-bold">
                          <span className="uppercase tracking-widest text-[9px] block mb-0.5 opacity-70">Nota de Ventas:</span>
                          {p.notaVentas}
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2 shrink-0">
                    <button onClick={() => cargarPedidoParaEditar(p)} className="bg-amber-100 text-amber-700 px-4 py-2.5 rounded-xl font-bold text-xs shadow-sm hover:bg-amber-200 transition-colors w-full sm:w-auto">Modificar</button>
                    <button onClick={() => anularPedidoVentas(p)} className="bg-red-100 text-red-700 px-4 py-2.5 rounded-xl font-bold text-xs shadow-sm hover:bg-red-200 transition-colors w-full sm:w-auto">Descartar</button>
                    <button onClick={() => cambiarEstadoPedido(p.id, 'Pendiente')} className="bg-sky-600 text-white px-6 py-2.5 rounded-xl font-black text-xs shadow hover:bg-sky-700 transition-colors w-full sm:w-auto">Retomar Pedido</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {vista === 'web' && puedeCrear && (
        <div className="animate-in fade-in bg-emerald-50 dark:bg-emerald-900/10 p-6 rounded-xl border border-emerald-200 dark:border-emerald-800">
          <h3 className="font-bold text-emerald-800 dark:text-emerald-500 mb-4 flex items-center gap-2"><Store /> Pedidos Recibidos del Portal Web</h3>
          {pedidosWeb.length === 0 ? <p className="text-sm text-emerald-600 dark:text-emerald-400">No hay nuevos pedidos de clientes web.</p> : (
            <div className="space-y-4">
              {pedidosWeb.map(p => (
                <div key={p.id} className="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-emerald-100 dark:border-slate-700 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 transition-colors shadow-sm">
                  <div>
                    <div className="font-black text-lg uppercase tracking-tight">{p.clienteNombre} <span className="text-xs font-normal text-slate-500">({p.clienteTelefono})</span></div>
                    <div className="text-xs font-semibold text-emerald-600 mt-1">Total Cotizado: ${p.montoUsd}</div>
                    <div className="text-xs text-slate-500 mt-2 bg-slate-50 dark:bg-slate-900 p-3 rounded-lg whitespace-pre-wrap">{p.productos}</div>

                    {p.notaVentas && (
                      <div className="mt-3 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-400 p-3 rounded-xl text-xs border border-amber-200 dark:border-amber-800/50 flex items-start gap-2 shadow-sm w-full">
                        <MessageSquare size={16} className="shrink-0 mt-0.5" />
                        <div className="flex-1 whitespace-pre-wrap font-bold">
                          <span className="uppercase tracking-widest text-[9px] block mb-0.5 opacity-70">Nota de Ventas:</span>
                          {p.notaVentas}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-col gap-1 mt-3">
                      <div className="text-xs font-bold text-slate-700 dark:text-slate-300">Ref: {p.referencia}</div>
                      {p.linkComprobantePago && <a href={p.linkComprobantePago} target="_blank" rel="noreferrer" className="text-xs text-sky-600 hover:underline flex items-center gap-1"><FileText size={12} /> Ver Comprobante Subido</a>}
                    </div>
                  </div>
                  <div className="flex flex-col gap-2 shrink-0">
                    <button onClick={() => { setFormData({ ...p, montoPago: p.montoUsd?.toString(), tasa: p.tasaAplicada?.toString() || config.tasaDia, tipoDespacho: 'Nacional' }); setEditId(p.id); setVista('nuevo'); }} className="bg-emerald-600 text-white px-5 py-2.5 rounded-xl text-xs font-bold hover:bg-emerald-700 flex items-center gap-2 transition-colors shadow-md"><CheckCircle size={14} /> Validar Venta</button>
                    <button onClick={() => cambiarEstadoPedido(p.id, 'En Espera (Sin Stock)')} className="bg-amber-500 text-white px-5 py-2.5 rounded-xl text-xs font-bold hover:bg-amber-600 flex items-center gap-2 transition-colors shadow-md"><Clock size={14} /> Mover a Espera</button>
                    <button onClick={() => cambiarEstadoPedido(p.id, 'Rechazado')} className="bg-red-50 text-red-600 px-5 py-2.5 rounded-xl text-xs font-bold hover:bg-red-100 flex items-center gap-2 transition-colors"><XCircle size={14} /> Descartar Web</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {isCatalogOpen && (
        <Suspense fallback={null}>
          <ModalCatalogo
            catalogo={catalogo}
            stock={stock}
            isOpen={isCatalogOpen}
            onClose={() => setIsCatalogOpen(false)}
            dialogs={dialogs}
            globalDiscountPercent={globalDiscountPercent}
            isGlobalDiscountActive={isGlobalDiscountActive}
            onConfirm={(txt, obj) => {
              setFormData(prev => {
                let nuevoCarritoObj = { ...(prev.carritoObj || {}) };
                let nuevoCarritoObsequios = { ...(prev.carritoObsequiosObj || {}) };
                let lineaTexto = txt;

                if (modoCatalogo === 'regalo') {
                  nuevoCarritoObsequios = { ...nuevoCarritoObsequios, ...obj };
                  lineaTexto = txt.split('\n').map(line => `${line} (OBSEQUIO)`).join('\n');
                } else {
                  nuevoCarritoObj = { ...nuevoCarritoObj, ...obj };
                }

                return {
                  ...prev,
                  productos: prev.productos ? `${prev.productos}\n${lineaTexto}` : lineaTexto,
                  carritoObj: nuevoCarritoObj,
                  carritoObsequiosObj: nuevoCarritoObsequios,
                  moneda: ['ZELLE', 'BINANCE', 'VES', 'USD'].includes(prev.moneda) ? prev.moneda : 'USD'
                };
              });
              setIsCatalogOpen(false);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}