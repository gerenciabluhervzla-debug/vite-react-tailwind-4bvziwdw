import React, { useState, useMemo } from 'react';
import {
  ArrowRightLeft,
  PlusCircle,
  X,
  Camera,
  Loader2,
  AlertTriangle,
  Search,
  Sparkles,
  FileText,
  CheckCircle,
  Trash2,
  Plus,
  MessageSquare,
  UploadCloud
} from 'lucide-react';
import { collection, doc, writeBatch, increment } from 'firebase/firestore';
import { URL_GOOGLE_SCRIPT, WORKER_GEMINI_URL } from '../../config/firebase';
import { compressImage, fileToBase64 } from '../../utils/image';
import { ROLES } from '../../config/constants';
import {
  MOTIVOS_SALIDA,
  aplanarCatalogo,
  analizarFacturaConIA,
  calcularImpactoStockMovimiento,
  construirUpdatesFirestoreStock,
  calcularFaltantesFactura
} from '../../utils/movimientos';

export default function ModalCrearMovimiento({
  tipo,
  direccionTransferencia = 'ENVIOS_A_RECEPCION',
  catalogo = [],
  stock = {},
  db,
  appId,
  loggear,
  perfil,
  dialogs,
  onClose
}) {
  const [carrito, setCarrito] = useState({});
  const [fotosUrls, setFotosUrls] = useState([]);
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [procesando, setProcesando] = useState(false);

  // Motivo y nota/observación
  const rol = perfil?.role;
  const [origenSalida, setOrigenSalida] = useState(
    rol === ROLES.DESPACHO ? 'envios' : 'recepcion'
  );
  const [motivoSalida, setMotivoSalida] = useState(MOTIVOS_SALIDA[0]);
  const [nota, setNota] = useState('');

  // Estados de Factura e IA (exclusivo de INGRESO)
  const [facturaUrl, setFacturaUrl] = useState('');
  const [facturaNombre, setFacturaNombre] = useState('');
  const [facturaBase64Cache, setFacturaBase64Cache] = useState(null); // { data, mimeType }
  const [subiendoFactura, setSubiendoFactura] = useState(false);
  const [analizandoIA, setAnalizandoIA] = useState(false);
  const [numeroFactura, setNumeroFactura] = useState('');
  const [proveedorFactura, setProveedorFactura] = useState('');
  const [lineasFactura, setLineasFactura] = useState([]);
  const [estadoRecepcionManual, setEstadoRecepcionManual] = useState('COMPLETA'); // 'COMPLETA' | 'INCOMPLETA'

  const isIngreso = tipo === 'INGRESO';
  const isTransfer = tipo === 'TRANSFERENCIA';
  const isSalida = tipo === 'SALIDA';
  const esRecepcionAEnvios = isTransfer && direccionTransferencia === 'RECEPCION_A_ENVIOS';
  const almacenOrigenTransfer = esRecepcionAEnvios ? 'recepcion' : 'envios';
  const almacenDestinoTransfer = esRecepcionAEnvios ? 'envios' : 'recepcion';

  const opcionesCatalogo = useMemo(() => {
    return aplanarCatalogo(catalogo).sort((a, b) => a.label.localeCompare(b.label));
  }, [catalogo]);

  const usandoTablaFactura = isIngreso && lineasFactura.length > 0;

  // Cuando hay líneas de factura, el carrito efectivo a ingresar a stock se deriva en vivo de ellas
  const itemsEfectivos = useMemo(() => {
    if (!usandoTablaFactura) return carrito;
    const mapa = {};
    lineasFactura.forEach((l) => {
      const qty = Math.max(0, Math.floor(Number(l.cantidadRecibida) || 0));
      if (l.llaveCatalogo && qty > 0) {
        mapa[l.llaveCatalogo] = (mapa[l.llaveCatalogo] || 0) + qty;
      }
    });
    return mapa;
  }, [usandoTablaFactura, lineasFactura, carrito]);

  const faltantesLive = useMemo(
    () => (usandoTablaFactura ? calcularFaltantesFactura(lineasFactura) : []),
    [usandoTablaFactura, lineasFactura]
  );

  const estadoRecepcionEfectivo = useMemo(() => {
    if (!isIngreso) return null;
    if (faltantesLive.length > 0) return 'INCOMPLETA';
    return estadoRecepcionManual;
  }, [isIngreso, faltantesLive, estadoRecepcionManual]);

  const totalFacturado = useMemo(
    () => lineasFactura.reduce((acc, l) => acc + Math.max(0, Math.floor(Number(l.cantidadFacturada) || 0)), 0),
    [lineasFactura]
  );

  const totalUnidadesEfectivas = useMemo(
    () => Object.values(itemsEfectivos).reduce((a, b) => a + (Number(b) || 0), 0),
    [itemsEfectivos]
  );

  const getMaxDisp = (key) => {
    const itemStock = stock[key] || 0;
    if (typeof itemStock !== 'object') return itemStock;
    if (isTransfer) return itemStock[almacenOrigenTransfer] || 0;
    if (isSalida) return itemStock[origenSalida] || 0;
    return 999999;
  };

  const updateQty = (key, delta, isConcentrado = false) => {
    setCarrito((prev) => {
      const actual = prev[key] || 0;
      const nuevo = Math.max(0, actual + delta);

      if ((isTransfer || isSalida) && delta > 0 && !isConcentrado) {
        if (nuevo > getMaxDisp(key)) return prev;
      }

      if (nuevo === 0) {
        const copia = { ...prev };
        delete copia[key];
        return copia;
      }
      return { ...prev, [key]: nuevo };
    });
  };

  const handleDirectInput = (key, val, isConcentrado = false) => {
    let num = parseInt(val, 10);
    if (isNaN(num) || num < 0) num = 0;

    if ((isTransfer || isSalida) && !isConcentrado) {
      const maxDisp = getMaxDisp(key);
      if (num > maxDisp) num = maxDisp;
    }

    setCarrito((prev) => {
      if (num === 0) {
        const copia = { ...prev };
        delete copia[key];
        return copia;
      }
      return { ...prev, [key]: num };
    });
  };

  const uploadToken = import.meta.env.VITE_UPLOAD_TOKEN || 'BLUHER_SECURE_TOKEN_2026';

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    if (!URL_GOOGLE_SCRIPT) {
      dialogs.alert('⚠️ Falta configurar el puente de Google Drive.', 'Configuración Faltante');
      return;
    }

    setSubiendoFoto(true);
    try {
      const base64Data = await compressImage(file, 900, 0.75);
      const response = await fetch(URL_GOOGLE_SCRIPT, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          tokenSecreto: uploadToken,
          fileName: `Evidencia_${tipo}_${Date.now()}.jpg`,
          mimeType: 'image/jpeg',
          data: base64Data
        })
      });
      const result = await response.json();
      if (result.url) {
        setFotosUrls((prev) => [...prev, result.url]);
      } else {
        throw new Error('No se recibió URL válida');
      }
    } catch (error) {
      console.error(error);
      dialogs.alert('Error subiendo la evidencia fotográfica a Drive.', 'Fallo de Red');
    } finally {
      setSubiendoFoto(false);
    }
  };

  const ejecutarLecturaFacturaIA = async (data, mimeType) => {
    if (!WORKER_GEMINI_URL) {
      dialogs.alert(
        'La URL del Worker de Gemini no está configurada. Puedes agregar las líneas de la factura manualmente.',
        'IA No Configurada'
      );
      return;
    }
    setAnalizandoIA(true);
    try {
      const resIA = await analizarFacturaConIA({
        workerUrl: WORKER_GEMINI_URL,
        base64Data: data,
        mimeType,
        catalogo
      });

      if (resIA.numeroFactura) setNumeroFactura(resIA.numeroFactura);
      if (resIA.proveedor) setProveedorFactura(resIA.proveedor);

      if (resIA.lineas.length > 0) {
        setLineasFactura(resIA.lineas);
        const sinMapear = resIA.lineas.filter((l) => !l.llaveCatalogo).length;
        if (sinMapear > 0) {
          dialogs.alert(
            `La IA extrajo ${resIA.lineas.length} producto(s) de la factura.\n\nRevisa y selecciona el producto exacto del sistema en las ${sinMapear} línea(s) marcadas en amarillo.`,
            'Factura Interpretada'
          );
        }
      } else {
        dialogs.alert(
          'La IA leyó el documento pero no identificó líneas de productos. Puedes agregarlas manualmente.',
          'Sin Productos Detectados'
        );
      }
    } catch (err) {
      console.error('Error analizando factura con IA:', err);
      dialogs.alert(
        'No se pudo interpretar automáticamente la factura con la IA. La factura quedó adjunta y puedes cargar los productos manualmente.',
        'Aviso de Lectura IA'
      );
    } finally {
      setAnalizandoIA(false);
    }
  };

  const handleFacturaUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setSubiendoFactura(true);
    try {
      const esPdf = file.type === 'application/pdf';
      const mimeType = esPdf ? 'application/pdf' : file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      const base64Data = esPdf
        ? await fileToBase64(file)
        : await compressImage(file, 1400, 0.85);

      setFacturaBase64Cache({ data: base64Data, mimeType });
      setFacturaNombre(file.name);

      if (URL_GOOGLE_SCRIPT) {
        const ext = esPdf ? 'pdf' : mimeType === 'image/png' ? 'png' : 'jpg';
        const response = await fetch(URL_GOOGLE_SCRIPT, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            tokenSecreto: uploadToken,
            fileName: `FacturaIngreso_${Date.now()}.${ext}`,
            mimeType,
            data: base64Data
          })
        });
        const result = await response.json();
        if (result.url) setFacturaUrl(result.url);
      }

      setSubiendoFactura(false);
      // Analizar automáticamente con IA
      if (WORKER_GEMINI_URL) {
        await ejecutarLecturaFacturaIA(base64Data, mimeType);
      }
    } catch (error) {
      console.error(error);
      dialogs.alert('Error procesando el archivo de la factura.', 'Error de Factura');
      setSubiendoFactura(false);
    }
  };

  const agregarLineaFacturaManual = () => {
    setLineasFactura((prev) => [
      ...prev,
      {
        idLinea: `fac_man_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        descripcionFactura: '',
        llaveCatalogo: '',
        cantidadFacturada: 1,
        cantidadRecibida: 1
      }
    ]);
  };

  const actualizarLineaFactura = (idx, campo, valor) => {
    setLineasFactura((prev) => {
      const copia = [...prev];
      const next = { ...copia[idx], [campo]: valor };
      if (campo === 'cantidadFacturada') {
        const numFact = Math.max(0, parseInt(valor, 10) || 0);
        next.cantidadFacturada = numFact;
        // Si estaba completa antes, acompañar el cambio
        if (estadoRecepcionManual === 'COMPLETA' && copia[idx].cantidadRecibida === copia[idx].cantidadFacturada) {
          next.cantidadRecibida = numFact;
        }
      }
      if (campo === 'cantidadRecibida') {
        const numRec = Math.max(0, parseInt(valor, 10) || 0);
        next.cantidadRecibida = numRec;
        if (numRec < (Number(next.cantidadFacturada) || 0)) {
          setEstadoRecepcionManual('INCOMPLETA');
        }
      }
      copia[idx] = next;
      return copia;
    });
  };

  const eliminarLineaFactura = (idx) => {
    setLineasFactura((prev) => prev.filter((_, i) => i !== idx));
  };

  const removeFoto = (indexToRemove) => {
    setFotosUrls((prev) => prev.filter((_, i) => i !== indexToRemove));
  };

  const handleSubmit = async () => {
    if (procesando) return;

    if (usandoTablaFactura) {
      const sinRelacionar = lineasFactura.filter((l) => !l.llaveCatalogo);
      if (sinRelacionar.length > 0) {
        return dialogs.alert(
          `Hay ${sinRelacionar.length} línea(s) de la factura sin relacionar con un producto del sistema. Selecciónalos en la columna "Producto en Sistema" o elimina las líneas que no correspondan.`,
          'Falta Relacionar Productos'
        );
      }
    }

    if (Object.keys(itemsEfectivos).length === 0) {
      return dialogs.alert(
        usandoTablaFactura
          ? 'Debes tener al menos 1 unidad recibida para registrar el ingreso.'
          : 'No has seleccionado ningún producto.',
        'Carrito Vacío'
      );
    }

    if (isSalida && !nota.trim()) {
      return dialogs.alert(
        'En las salidas por daños, merma o ajustes es obligatorio escribir un mensaje/observación explicando lo sucedido.',
        'Observación Obligatoria'
      );
    }

    if (isIngreso) {
      if (fotosUrls.length === 0 && !facturaUrl) {
        return dialogs.alert(
          'Debes adjuntar la factura del pedido o al menos una fotografía como soporte del ingreso.',
          'Soporte Obligatorio'
        );
      }
    } else if (fotosUrls.length === 0) {
      return dialogs.alert(
        'Debes incluir al menos una foto como soporte físico de la operación.',
        'Soporte Obligatorio'
      );
    }

    setProcesando(true);

    try {
      const origenFinal = isSalida
        ? origenSalida.toUpperCase()
        : isTransfer
          ? almacenOrigenTransfer.toUpperCase()
          : 'PROVEEDOR';

      const destinoFinal = isSalida
        ? 'AJUSTE/MERMAS'
        : isTransfer
          ? almacenDestinoTransfer.toUpperCase()
          : 'ENVIOS';

      const statusFinal = isIngreso ? 'COMPLETADO' : 'PENDIENTE';

      const nuevoMovimiento = {
        tipo,
        origen: origenFinal,
        destino: destinoFinal,
        items: itemsEfectivos,
        fotos: fotosUrls,
        status: statusFinal,
        nota: nota.trim(),
        fechaCreacion: Date.now(),
        creadoPor: perfil.nombre
      };

      if (isSalida) {
        nuevoMovimiento.motivoSalida = motivoSalida;
      }

      if (isIngreso) {
        if (facturaUrl) nuevoMovimiento.facturaUrl = facturaUrl;
        if (facturaNombre) nuevoMovimiento.facturaNombre = facturaNombre;
        if (numeroFactura.trim()) nuevoMovimiento.numeroFactura = numeroFactura.trim();
        if (proveedorFactura.trim()) nuevoMovimiento.proveedorFactura = proveedorFactura.trim();
        nuevoMovimiento.estadoRecepcion = estadoRecepcionEfectivo || 'COMPLETA';
        if (usandoTablaFactura) {
          nuevoMovimiento.facturaDetalle = lineasFactura.map((l) => ({
            descripcionFactura: l.descripcionFactura || l.llaveCatalogo.replace('|', ' - '),
            llaveCatalogo: l.llaveCatalogo,
            cantidadFacturada: Math.max(0, Math.floor(Number(l.cantidadFacturada) || 0)),
            cantidadRecibida: Math.max(0, Math.floor(Number(l.cantidadRecibida) || 0))
          }));
        }
      }

      const batch = writeBatch(db);
      const movRef = doc(collection(db, 'artifacts', appId, 'public', 'data', 'movimientos'));
      batch.set(movRef, nuevoMovimiento);

      const impacto = calcularImpactoStockMovimiento(nuevoMovimiento);
      const stockUpdates = construirUpdatesFirestoreStock(impacto, increment);
      if (Object.keys(stockUpdates).length > 0) {
        const stockRef = doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock');
        batch.set(stockRef, stockUpdates, { merge: true });
      }

      await batch.commit();

      const detalleLog = isTransfer
        ? `${perfil.nombre} generó traspaso ${origenFinal} → ${destinoFinal} (${totalUnidadesEfectivas} uds).`
        : isSalida
          ? `${perfil.nombre} registró salida [${motivoSalida}] desde ${origenFinal} (${totalUnidadesEfectivas} uds): ${nota.trim()}`
          : `${perfil.nombre} cargó ingreso ${nuevoMovimiento.estadoRecepcion}${numeroFactura ? ` Fact. ${numeroFactura}` : ''} (${totalUnidadesEfectivas} uds).`;

      loggear(`MOVIMIENTO_${tipo}`, detalleLog);

      const msgExito = isSalida
        ? 'La salida fue registrada y requiere aprobación del administrador para descontar del inventario.'
        : isTransfer
          ? esRecepcionAEnvios
            ? 'Traspaso enviado a Envíos. Las unidades salieron de Recepción y quedan pendientes de certificación en Envíos.'
            : 'Traspaso enviado a Recepción. Las unidades salieron de Envíos y quedan pendientes de aprobación en Recepción.'
          : nuevoMovimiento.estadoRecepcion === 'INCOMPLETA'
            ? `Ingreso registrado como INCOMPLETO. Se sumaron ${totalUnidadesEfectivas} uds recibidas a Envíos y quedaron registrados los faltantes de factura para completar luego.`
            : `Ingreso registrado y sumado al almacén de Envíos (${totalUnidadesEfectivas} uds).`;

      dialogs.alert(msgExito, 'Movimiento Procesado');
      onClose();
    } catch (e) {
      console.error(e);
      dialogs.alert('Error de conexión al procesar el movimiento.', 'Error');
      setProcesando(false);
    }
  };

  const categoriasFiltradas = catalogo
    .map((cat) => {
      const productosFiltrados = (cat.productos || []).filter((prod) =>
        prod.nombre.toLowerCase().includes(busqueda.toLowerCase())
      );
      return { ...cat, productos: productosFiltrados };
    })
    .filter((cat) => cat.productos.length > 0);

  return (
    <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[80] flex items-center justify-center p-2 md:p-4 animate-in fade-in">
      <div className="bg-white dark:bg-slate-800 rounded-2xl md:rounded-3xl shadow-2xl w-full max-w-5xl h-[98vh] md:h-[95vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 border border-slate-200 dark:border-slate-700">
        {/* ENCABEZADO */}
        <div className="border-b dark:border-slate-700 bg-white dark:bg-slate-800 flex flex-col shrink-0">
          <div className="px-4 py-3.5 md:px-6 md:py-4 flex justify-between items-center">
            <h2 className="text-lg md:text-2xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2 md:gap-3">
              {isTransfer && (
                <>
                  <ArrowRightLeft className={esRecepcionAEnvios ? 'text-indigo-600' : 'text-purple-600'} />
                  {esRecepcionAEnvios ? 'Traspaso: Recepción → Envíos' : 'Traspaso: Envíos → Recepción'}
                </>
              )}
              {isSalida && (
                <>
                  <AlertTriangle className="text-red-600" /> Registrar Salida (Daños / Merma)
                </>
              )}
              {isIngreso && (
                <>
                  <PlusCircle className="text-emerald-600" /> Cargar Ingreso a Envíos
                </>
              )}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="p-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-full transition-colors"
            >
              <X size={20} className="text-slate-500 dark:text-slate-400" />
            </button>
          </div>

          {/* Barra superior de búsqueda / origen / motivo */}
          <div className="px-4 pb-3 md:px-6 md:pb-4 flex flex-col md:flex-row gap-3">
            {!usandoTablaFactura && (
              <div className="relative flex-1">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input
                  type="text"
                  placeholder="Buscar producto por nombre..."
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  className="w-full pl-11 pr-4 py-2.5 bg-slate-100 dark:bg-slate-900 border-none rounded-xl text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-sky-500 outline-none transition-all shadow-inner text-sm"
                />
              </div>
            )}

            {isSalida && (
              <>
                <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-900 rounded-xl px-3 shadow-inner">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest whitespace-nowrap">
                    Almacén:
                  </label>
                  <select
                    value={origenSalida}
                    onChange={(e) => {
                      setOrigenSalida(e.target.value);
                      setCarrito({});
                    }}
                    className="bg-transparent border-none text-slate-800 dark:text-slate-100 focus:ring-0 outline-none py-2.5 pr-2 text-sm font-bold cursor-pointer"
                  >
                    <option value="recepcion">Recepción</option>
                    <option value="envios">Envíos</option>
                  </select>
                </div>

                <div className="flex items-center gap-2 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl px-3">
                  <label className="text-[10px] font-black text-red-700 dark:text-red-300 uppercase tracking-widest whitespace-nowrap">
                    Motivo:
                  </label>
                  <select
                    value={motivoSalida}
                    onChange={(e) => setMotivoSalida(e.target.value)}
                    className="bg-transparent border-none text-red-900 dark:text-red-200 focus:ring-0 outline-none py-2.5 pr-2 text-sm font-bold cursor-pointer"
                  >
                    {MOTIVOS_SALIDA.map((m) => (
                      <option key={m} value={m} className="text-slate-900">
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {isTransfer && (
              <div className={`px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 border ${
                esRecepcionAEnvios
                  ? 'bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                  : 'bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800'
              }`}>
                <span>Origen: {esRecepcionAEnvios ? 'Recepción' : 'Envíos'}</span>
                <span>→</span>
                <span>Destino: {esRecepcionAEnvios ? 'Envíos (Pend. Certificación)' : 'Recepción (Pend. Aprobación)'}</span>
              </div>
            )}
          </div>
        </div>

        {/* CUERPO SCROLLEABLE */}
        <div className="flex-1 overflow-y-auto p-4 md:p-6 bg-[#f8fafc] dark:bg-slate-900 space-y-5">
          {/* SECCIÓN DE FACTURA + IA (SOLO INGRESO) */}
          {isIngreso && (
            <div className="bg-white dark:bg-slate-800 p-4 md:p-5 rounded-2xl border-2 border-emerald-200 dark:border-emerald-800/70 shadow-sm space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h3 className="font-black text-sm text-emerald-900 dark:text-emerald-300 uppercase tracking-wider flex items-center gap-2">
                    <Sparkles size={16} className="text-emerald-600" />
                    Factura del Pedido (Lectura Inteligente IA)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Sube la imagen o PDF de la factura para extraer productos automáticamente, corregir nombres y marcar si llegó completa o incompleta.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2 shrink-0">
                  <label className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer shadow-sm transition-colors">
                    {subiendoFactura || analizandoIA ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <UploadCloud size={15} />
                    )}
                    {subiendoFactura
                      ? 'Subiendo...'
                      : analizandoIA
                        ? 'Interpretando IA...'
                        : facturaUrl
                          ? 'Cambiar Factura'
                          : 'Subir Factura (Img/PDF)'}
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className="hidden"
                      onChange={handleFacturaUpload}
                      disabled={subiendoFactura || analizandoIA}
                    />
                  </label>

                  {facturaBase64Cache && !analizandoIA && (
                    <button
                      type="button"
                      onClick={() =>
                        ejecutarLecturaFacturaIA(
                          facturaBase64Cache.data,
                          facturaBase64Cache.mimeType
                        )
                      }
                      className="px-3 py-2.5 rounded-xl bg-sky-100 hover:bg-sky-200 dark:bg-sky-900/40 text-sky-800 dark:text-sky-300 font-black text-xs uppercase tracking-wider flex items-center gap-1.5 transition-colors"
                    >
                      <Sparkles size={14} /> Re-analizar
                    </button>
                  )}

                  {!usandoTablaFactura && (
                    <button
                      type="button"
                      onClick={agregarLineaFacturaManual}
                      className="px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1 transition-colors"
                    >
                      <Plus size={14} /> Comparar vs Factura Manual
                    </button>
                  )}
                </div>
              </div>

              {/* Datos de Factura + Estado Completa / Incompleta */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">
                    N° Factura / Referencia
                  </label>
                  <input
                    type="text"
                    value={numeroFactura}
                    onChange={(e) => setNumeroFactura(e.target.value)}
                    placeholder="Ej: FAC-004521"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">
                    Proveedor (Opcional)
                  </label>
                  <input
                    type="text"
                    value={proveedorFactura}
                    onChange={(e) => setProveedorFactura(e.target.value)}
                    placeholder="Nombre del proveedor"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">
                    Estado de Mercancía
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEstadoRecepcionManual('COMPLETA')}
                      disabled={faltantesLive.length > 0}
                      className={`py-2 px-2 rounded-xl text-[11px] font-black uppercase border transition-all flex items-center justify-center gap-1 ${
                        estadoRecepcionEfectivo === 'COMPLETA'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-500 border-slate-200 dark:border-slate-700 disabled:opacity-40'
                      }`}
                    >
                      <CheckCircle size={13} /> Completa
                    </button>
                    <button
                      type="button"
                      onClick={() => setEstadoRecepcionManual('INCOMPLETA')}
                      className={`py-2 px-2 rounded-xl text-[11px] font-black uppercase border transition-all flex items-center justify-center gap-1 ${
                        estadoRecepcionEfectivo === 'INCOMPLETA'
                          ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-500 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <AlertTriangle size={13} /> Incompleta
                    </button>
                  </div>
                </div>
              </div>

              {facturaUrl && (
                <div className="flex items-center justify-between gap-2 bg-emerald-50 dark:bg-emerald-900/20 px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800 text-xs">
                  <a
                    href={facturaUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-bold text-emerald-700 dark:text-emerald-300 hover:underline flex items-center gap-1.5 truncate"
                  >
                    <FileText size={14} className="shrink-0" />
                    Factura adjunta: {facturaNombre || 'Ver documento en Drive'}
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setFacturaUrl('');
                      setFacturaNombre('');
                      setFacturaBase64Cache(null);
                    }}
                    className="text-red-500 hover:text-red-700 text-[11px] font-black shrink-0"
                  >
                    Quitar
                  </button>
                </div>
              )}

              {/* Tabla de Mapeo de Líneas de Factura */}
              {usandoTablaFactura && (
                <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-700">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      Productos de la Factura (Relaciona y verifica cantidades recibidas)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={agregarLineaFacturaManual}
                        className="text-[11px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 flex items-center gap-1"
                      >
                        <Plus size={13} /> Agregar Línea
                      </button>
                      <button
                        type="button"
                        onClick={() => setLineasFactura([])}
                        className="text-[11px] font-bold text-slate-500 hover:text-red-500 underline"
                      >
                        Usar selector catálogo
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                    <table className="w-full text-left text-xs border-collapse min-w-[650px]">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400 uppercase text-[10px]">
                          <th className="p-2.5 font-black">Texto en Factura</th>
                          <th className="p-2.5 font-black">Producto en Sistema *</th>
                          <th className="p-2.5 font-black text-center w-24">Facturado</th>
                          <th className="p-2.5 font-black text-center w-24">Recibido</th>
                          <th className="p-2.5 font-black text-center w-20">Faltante</th>
                          <th className="p-2.5 w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                        {lineasFactura.map((linea, idx) => {
                          const falt = Math.max(
                            0,
                            (Number(linea.cantidadFacturada) || 0) - (Number(linea.cantidadRecibida) || 0)
                          );
                          const sinMap = !linea.llaveCatalogo;
                          return (
                            <tr
                              key={linea.idLinea || idx}
                              className={
                                sinMap
                                  ? 'bg-amber-50/70 dark:bg-amber-950/20'
                                  : falt > 0
                                    ? 'bg-orange-50/40 dark:bg-orange-950/15'
                                    : 'bg-white dark:bg-slate-800'
                              }
                            >
                              <td className="p-2">
                                <input
                                  type="text"
                                  value={linea.descripcionFactura}
                                  onChange={(e) =>
                                    actualizarLineaFactura(idx, 'descripcionFactura', e.target.value)
                                  }
                                  placeholder="Nombre según factura..."
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-emerald-500"
                                />
                              </td>
                              <td className="p-2">
                                <select
                                  value={linea.llaveCatalogo}
                                  onChange={(e) =>
                                    actualizarLineaFactura(idx, 'llaveCatalogo', e.target.value)
                                  }
                                  className={`w-full px-2.5 py-1.5 rounded-lg border-2 text-xs font-bold outline-none ${
                                    sinMap
                                      ? 'border-amber-400 bg-amber-50 dark:bg-amber-900/30 text-amber-900 dark:text-amber-200'
                                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-white focus:border-emerald-500'
                                  }`}
                                >
                                  <option value="">-- Relacionar con producto --</option>
                                  {opcionesCatalogo.map((op) => (
                                    <option key={op.key} value={op.key}>
                                      {op.label}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="p-2 text-center">
                                <input
                                  type="number"
                                  min="0"
                                  value={linea.cantidadFacturada}
                                  onChange={(e) =>
                                    actualizarLineaFactura(idx, 'cantidadFacturada', e.target.value)
                                  }
                                  className="w-16 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-center font-black text-slate-700 dark:text-slate-200 outline-none focus:border-sky-500"
                                />
                              </td>
                              <td className="p-2 text-center">
                                <input
                                  type="number"
                                  min="0"
                                  value={linea.cantidadRecibida}
                                  onChange={(e) =>
                                    actualizarLineaFactura(idx, 'cantidadRecibida', e.target.value)
                                  }
                                  className="w-16 px-2 py-1.5 rounded-lg border-2 border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-center font-black text-emerald-700 dark:text-emerald-300 outline-none focus:border-emerald-500"
                                />
                              </td>
                              <td className="p-2 text-center">
                                {falt > 0 ? (
                                  <span className="bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 px-2 py-0.5 rounded font-black text-[11px]">
                                    -{falt}
                                  </span>
                                ) : (
                                  <span className="text-emerald-600 font-bold text-[11px]">OK</span>
                                )}
                              </td>
                              <td className="p-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => eliminarLineaFactura(idx)}
                                  className="text-slate-400 hover:text-red-500 p-1"
                                  title="Quitar línea"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/70 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">
                    <span className="text-slate-600 dark:text-slate-300">
                      Facturado: <strong>{totalFacturado} uds</strong> · Recibido (entra a stock hoy):{' '}
                      <strong className="text-emerald-600 dark:text-emerald-400">{totalUnidadesEfectivas} uds</strong>
                    </span>
                    {faltantesLive.length > 0 ? (
                      <span className="text-amber-700 dark:text-amber-300 font-black">
                        ⚠️ Quedarán {faltantesLive.reduce((a, f) => a + f.faltante, 0)} uds pendientes por llegar (se podrán completar luego)
                      </span>
                    ) : (
                      <span className="text-emerald-700 dark:text-emerald-400 font-black">
                        ✅ Mercancía completa según factura
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SELECTOR VISUAL DEL CATÁLOGO (cuando NO está activa la tabla de factura) */}
          {!usandoTablaFactura && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6 items-start content-start">
              {categoriasFiltradas.length === 0 ? (
                <div className="col-span-1 md:col-span-2 text-center py-12 text-slate-400 font-bold">
                  No se encontraron productos con &ldquo;{busqueda}&rdquo;
                </div>
              ) : (
                categoriasFiltradas.map((cat) => {
                  const esCatConcentrado = cat.categoria.toLowerCase().includes('concentrado');

                  return (
                    <div
                      key={cat.categoria}
                      className="bg-white dark:bg-slate-800 p-4 md:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm"
                    >
                      <h3 className="font-bold text-[10px] md:text-xs uppercase tracking-widest text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-700 pb-2 mb-3 md:mb-4">
                        {cat.categoria}
                      </h3>
                      {cat.productos.map((prod) => {
                        const isConcentrado =
                          esCatConcentrado || prod.nombre.toLowerCase().includes('concentrado');

                        return (
                          <div key={prod.nombre} className="mb-4 last:mb-0">
                            <div className="text-sm font-bold text-slate-800 dark:text-slate-200 mb-1">
                              {prod.nombre}
                            </div>
                            {prod.presentaciones.map((pres) => {
                              const key = `${prod.nombre}|${pres}`;
                              const qty = carrito[key] || 0;
                              return (
                                <div
                                  key={pres}
                                  className="flex justify-between items-center text-xs md:text-sm py-2 border-b border-slate-50 dark:border-slate-700/50"
                                >
                                  <span className="font-medium text-slate-600 dark:text-slate-400">
                                    {pres}
                                    {(isTransfer || isSalida) && (
                                      <span
                                        className={`text-[9px] md:text-[10px] font-bold px-1.5 py-0.5 rounded ml-1.5 md:ml-2 tracking-widest uppercase ${
                                          isSalida
                                            ? 'text-red-600 bg-red-50 dark:bg-red-900/30'
                                            : esRecepcionAEnvios
                                              ? 'text-indigo-600 bg-indigo-50 dark:bg-indigo-900/30'
                                              : 'text-sky-600 bg-sky-50 dark:bg-sky-900/30'
                                        }`}
                                      >
                                        {isConcentrado ? 'Disp: ∞' : `Disp: ${getMaxDisp(key)}`}
                                      </span>
                                    )}
                                  </span>
                                  <div className="flex items-center gap-1 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-1 rounded-lg">
                                    <button
                                      type="button"
                                      onClick={() => updateQty(key, -1, isConcentrado)}
                                      className="bg-white dark:bg-slate-800 px-2 py-0.5 md:py-1 rounded text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white font-bold shadow-sm"
                                    >
                                      -
                                    </button>

                                    <input
                                      type="number"
                                      min="0"
                                      value={qty === 0 ? '' : qty}
                                      onChange={(e) =>
                                        handleDirectInput(key, e.target.value, isConcentrado)
                                      }
                                      className="w-10 md:w-12 text-center font-black text-slate-800 dark:text-white bg-transparent outline-none focus:ring-2 focus:ring-sky-500 rounded"
                                      placeholder="0"
                                    />

                                    <button
                                      type="button"
                                      onClick={() => updateQty(key, 1, isConcentrado)}
                                      className="bg-white dark:bg-slate-800 px-2 py-0.5 md:py-1 rounded text-sky-600 dark:text-sky-400 hover:text-sky-800 font-bold shadow-sm"
                                    >
                                      +
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* PIE DEL MODAL: NOTA + EVIDENCIAS + CONFIRMAR */}
        <div className="p-3 md:p-5 border-t dark:border-slate-700 bg-white dark:bg-slate-800 flex flex-col gap-3 shrink-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Observación / Mensaje */}
            <div className="bg-slate-50 dark:bg-slate-900/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col gap-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <MessageSquare size={12} />
                {isSalida
                  ? 'Mensaje / Explicación del Daño o Merma (Obligatorio)'
                  : 'Observación / Nota (Opcional)'}
              </label>
              <textarea
                rows={2}
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                placeholder={
                  isSalida
                    ? 'Ej: Envase roto al mover caja en almacén / producto vencido...'
                    : isIngreso
                      ? 'Ej: Faltaron 2 litros, el proveedor los repone el viernes...'
                      : 'Ej: Reposición urgente para entregas de tienda...'
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none focus:border-sky-500 resize-none"
              />
            </div>

            {/* Evidencias Fotográficas */}
            <div
              className={`${
                isSalida
                  ? 'bg-red-50 dark:bg-red-900/20 border-red-100 dark:border-red-900/50'
                  : isTransfer
                    ? esRecepcionAEnvios
                      ? 'bg-indigo-50 dark:bg-indigo-900/20 border-indigo-100 dark:border-indigo-900/50'
                      : 'bg-purple-50 dark:bg-purple-900/20 border-purple-100 dark:border-purple-900/50'
                    : 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-100 dark:border-emerald-900/50'
              } p-3 border rounded-xl flex flex-col gap-2 transition-colors`}
            >
              <label
                className={`text-[10px] font-black uppercase tracking-widest block ${
                  isSalida
                    ? 'text-red-800 dark:text-red-400'
                    : isTransfer
                      ? esRecepcionAEnvios
                        ? 'text-indigo-800 dark:text-indigo-300'
                        : 'text-purple-800 dark:text-purple-400'
                      : 'text-emerald-800 dark:text-emerald-400'
                }`}
              >
                {isIngreso
                  ? 'Fotos Físicas de Mercancía (Obligatorio si no subes factura)'
                  : 'Evidencias Fotográficas (Mínimo 1)'}
              </label>

              <div className="flex gap-2 flex-wrap items-center">
                {fotosUrls.map((url, idx) => (
                  <div key={idx} className="relative group">
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className={`w-10 h-10 md:w-11 md:h-11 bg-white dark:bg-slate-800 border-2 rounded-xl flex items-center justify-center shadow-sm hover:scale-105 transition-transform ${
                        isSalida
                          ? 'border-red-400 text-red-500'
                          : isTransfer
                            ? esRecepcionAEnvios
                              ? 'border-indigo-400 text-indigo-500'
                              : 'border-purple-400 text-purple-500'
                            : 'border-emerald-400 text-emerald-500'
                      }`}
                      title={`Ver foto ${idx + 1}`}
                    >
                      <Camera size={17} />
                    </a>
                    <button
                      type="button"
                      onClick={() => removeFoto(idx)}
                      className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 shadow-md"
                      title="Eliminar foto"
                    >
                      <X size={10} />
                    </button>
                  </div>
                ))}

                <label
                  className={`w-10 h-10 md:w-11 md:h-11 text-white rounded-xl cursor-pointer flex items-center justify-center shadow-md transition-colors ${
                    fotosUrls.length > 0 || (isIngreso && facturaUrl)
                      ? isSalida
                        ? 'bg-red-400 hover:bg-red-500'
                        : isTransfer
                          ? esRecepcionAEnvios
                            ? 'bg-indigo-400 hover:bg-indigo-500'
                            : 'bg-purple-400 hover:bg-purple-500'
                          : 'bg-emerald-400 hover:bg-emerald-500'
                      : isSalida
                        ? 'bg-red-600 hover:bg-red-700 animate-pulse'
                        : isTransfer
                          ? esRecepcionAEnvios
                            ? 'bg-indigo-600 hover:bg-indigo-700 animate-pulse'
                            : 'bg-purple-600 hover:bg-purple-700 animate-pulse'
                          : 'bg-emerald-600 hover:bg-emerald-700 animate-pulse'
                  }`}
                  title="Añadir foto"
                >
                  {subiendoFoto ? <Loader2 size={18} className="animate-spin" /> : <PlusCircle size={20} />}
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={handleFileUpload}
                    disabled={subiendoFoto}
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="flex justify-between items-center gap-2 pt-1">
            <div className="font-bold text-slate-500 dark:text-slate-400 text-sm md:text-base">
              Total a mover:{' '}
              <span className="text-lg md:text-2xl font-black text-slate-800 dark:text-white ml-1">
                {totalUnidadesEfectivas} uds
              </span>
            </div>

            <button
              type="button"
              onClick={handleSubmit}
              disabled={procesando || subiendoFoto || subiendoFactura || analizandoIA}
              className={`${
                isSalida
                  ? 'bg-red-600 hover:bg-red-700'
                  : isTransfer
                    ? esRecepcionAEnvios
                      ? 'bg-indigo-600 hover:bg-indigo-700'
                      : 'bg-purple-600 hover:bg-purple-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
              } text-white font-black py-2.5 px-5 md:py-3 md:px-8 rounded-xl shadow-lg transition-all hover:-translate-y-0.5 text-xs md:text-sm uppercase tracking-wider disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              {procesando
                ? 'Procesando...'
                : isSalida
                  ? 'Confirmar Salida'
                  : isTransfer
                    ? esRecepcionAEnvios
                      ? 'Enviar a Envíos'
                      : 'Enviar a Recepción'
                    : 'Registrar Ingreso'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
