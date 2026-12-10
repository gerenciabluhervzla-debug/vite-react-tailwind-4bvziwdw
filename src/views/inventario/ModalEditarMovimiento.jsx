import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Save,
  Plus,
  Trash2,
  AlertCircle,
  Camera,
  Loader2,
  PlusCircle,
  FileText,
  UploadCloud,
  MessageSquare
} from 'lucide-react';
import { doc, writeBatch, increment, deleteField } from 'firebase/firestore';
import { URL_GOOGLE_SCRIPT } from '../../config/firebase';
import { compressImage, fileToBase64 } from '../../utils/image';
import {
  MOTIVOS_SALIDA,
  getMetaMovimiento,
  etiquetaAlmacen,
  calcularDeltaEdicionMovimiento,
  construirUpdatesFirestoreStock,
  aplanarCatalogo
} from '../../utils/movimientos';

export default function ModalEditarMovimiento({
  movimiento,
  catalogo = [],
  db,
  appId,
  loggear,
  perfil,
  dialogs,
  onClose,
  onUpdated
}) {
  const meta = useMemo(() => getMetaMovimiento(movimiento), [movimiento]);

  const [lineas, setLineas] = useState([]);
  const [fotosUrls, setFotosUrls] = useState([]);
  const [facturaUrl, setFacturaUrl] = useState('');
  const [facturaNombre, setFacturaNombre] = useState('');
  const [numeroFactura, setNumeroFactura] = useState('');
  const [proveedorFactura, setProveedorFactura] = useState('');
  const [estadoRecepcion, setEstadoRecepcion] = useState('COMPLETA');
  const [motivoSalida, setMotivoSalida] = useState(MOTIVOS_SALIDA[0]);
  const [origenSalida, setOrigenSalida] = useState('envios');
  const [nota, setNota] = useState('');

  const [subiendoFoto, setSubiendoFoto] = useState(false);
  const [subiendoFactura, setSubiendoFactura] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const uploadToken = import.meta.env.VITE_UPLOAD_TOKEN || 'BLUHER_SECURE_TOKEN_2026';

  const opcionesProductos = useMemo(() => {
    const lista = aplanarCatalogo(catalogo).map((o) => ({
      id: o.key,
      nombre: o.label
    }));

    const itemsExistentes = movimiento?.items || movimiento?.carritoObj || {};
    Object.keys(itemsExistentes).forEach((prodId) => {
      if (!lista.some((item) => item.id === prodId)) {
        lista.push({ id: prodId, nombre: prodId.replace(/\|/g, ' - ') });
      }
    });

    lista.sort((a, b) => String(a.nombre || a.id).localeCompare(String(b.nombre || b.id)));
    return lista;
  }, [catalogo, movimiento]);

  useEffect(() => {
    if (!movimiento) return;
    const itemsObj = movimiento.items || movimiento.carritoObj || {};
    setLineas(
      Object.entries(itemsObj).map(([id, qty]) => ({
        id,
        qty: Number(qty) || 1
      }))
    );

    const fotosIniciales =
      Array.isArray(movimiento.fotos) && movimiento.fotos.length > 0
        ? [...movimiento.fotos]
        : movimiento.foto
          ? [movimiento.foto]
          : [];
    setFotosUrls(fotosIniciales);

    setFacturaUrl(movimiento.facturaUrl || '');
    setFacturaNombre(movimiento.facturaNombre || '');
    setNumeroFactura(movimiento.numeroFactura || '');
    setProveedorFactura(movimiento.proveedorFactura || '');
    setEstadoRecepcion(movimiento.estadoRecepcion || 'COMPLETA');
    setMotivoSalida(movimiento.motivoSalida || MOTIVOS_SALIDA[0]);
    setOrigenSalida(meta.origenKey || 'envios');
    setNota(movimiento.nota || '');
  }, [movimiento, meta.origenKey]);

  const agregarLinea = () => setLineas((prev) => [...prev, { id: '', qty: 1 }]);
  const eliminarLinea = (index) => setLineas((prev) => prev.filter((_, i) => i !== index));
  const actualizarLinea = (index, campo, valor) => {
    setLineas((prev) => {
      const copia = [...prev];
      copia[index] = { ...copia[index], [campo]: valor };
      return copia;
    });
  };

  const handleUploadFoto = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (!URL_GOOGLE_SCRIPT) {
      return dialogs.alert('⚠️ Falta configurar el puente de Google Drive.', 'Configuración Faltante');
    }
    setSubiendoFoto(true);
    try {
      const base64Data = await compressImage(file, 900, 0.75);
      const response = await fetch(URL_GOOGLE_SCRIPT, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          tokenSecreto: uploadToken,
          fileName: `EvidenciaEdit_${meta.tipo}_${Date.now()}.jpg`,
          mimeType: 'image/jpeg',
          data: base64Data
        })
      });
      const result = await response.json();
      if (result.url) setFotosUrls((prev) => [...prev, result.url]);
      else throw new Error('URL inválida');
    } catch (err) {
      console.error(err);
      dialogs.alert('Error subiendo la imagen a Drive.', 'Fallo de Red');
    } finally {
      setSubiendoFoto(false);
    }
  };

  const handleUploadFactura = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (!URL_GOOGLE_SCRIPT) {
      return dialogs.alert('⚠️ Falta configurar el puente de Google Drive.', 'Configuración Faltante');
    }
    setSubiendoFactura(true);
    try {
      const esPdf = file.type === 'application/pdf';
      const mimeType = esPdf ? 'application/pdf' : file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      const ext = esPdf ? 'pdf' : mimeType === 'image/png' ? 'png' : 'jpg';
      const base64Data = esPdf
        ? await fileToBase64(file)
        : await compressImage(file, 1400, 0.85);
      const response = await fetch(URL_GOOGLE_SCRIPT, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          tokenSecreto: uploadToken,
          fileName: `FacturaEdit_${Date.now()}.${ext}`,
          mimeType,
          data: base64Data
        })
      });
      const result = await response.json();
      if (result.url) {
        setFacturaUrl(result.url);
        setFacturaNombre(file.name);
      } else {
        throw new Error('URL inválida');
      }
    } catch (err) {
      console.error(err);
      dialogs.alert('Error subiendo la factura a Drive.', 'Fallo de Red');
    } finally {
      setSubiendoFactura(false);
    }
  };

  const mensajeImpactoStock = useMemo(() => {
    if (meta.esIngreso && meta.esCompletado) {
      return `Los cambios en productos o cantidades ajustarán automáticamente el almacén de ${etiquetaAlmacen(meta.destinoKey)}.`;
    }
    if (meta.esSalida && !meta.esCompletado) {
      return 'Esta salida aún está pendiente de aprobación, por lo que editarla no altera el stock hasta que sea aprobada.';
    }
    if (meta.esSalida && meta.esCompletado) {
      return `Esta salida ya fue aprobada: cualquier diferencia en cantidades o almacén se reajustará automáticamente en el inventario.`;
    }
    if (meta.esTransferencia && !meta.esCompletado) {
      return `Traspaso pendiente (${etiquetaAlmacen(meta.origenKey)} → ${etiquetaAlmacen(meta.destinoKey)}): las diferencias se reajustarán automáticamente en ${etiquetaAlmacen(meta.origenKey)}.`;
    }
    if (meta.esTransferencia && meta.esCompletado) {
      return `Traspaso completado (${etiquetaAlmacen(meta.origenKey)} → ${etiquetaAlmacen(meta.destinoKey)}): las diferencias se reajustarán automáticamente en AMBOS almacenes.`;
    }
    return 'El stock se reajustará automáticamente según los cambios guardados.';
  }, [meta]);

  const guardarEdicion = async () => {
    if (lineas.length === 0) {
      return dialogs.alert('Debes incluir al menos un producto.', 'Lista Vacía');
    }
    if (lineas.some((l) => !l.id || Number(l.qty) <= 0)) {
      return dialogs.alert('Todas las líneas deben tener un producto válido y cantidad mayor a 0.', 'Datos Incompletos');
    }
    if (meta.esSalida && !nota.trim()) {
      return dialogs.alert('En salidas por daños/merma la observación es obligatoria.', 'Falta Observación');
    }

    setGuardando(true);
    try {
      const nuevosItemsObj = {};
      lineas.forEach((linea) => {
        const qty = Math.floor(Number(linea.qty) || 0);
        if (linea.id && qty > 0) {
          nuevosItemsObj[linea.id] = (nuevosItemsObj[linea.id] || 0) + qty;
        }
      });

      const movActualizadoParaDelta = {
        ...movimiento,
        items: nuevosItemsObj,
        origen: meta.esSalida ? origenSalida.toUpperCase() : movimiento.origen
      };

      const deltas = calcularDeltaEdicionMovimiento(movimiento, movActualizadoParaDelta);
      const stockUpdates = construirUpdatesFirestoreStock(deltas, increment);

      const batch = writeBatch(db);
      const stockRef = doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock');
      const movRef = doc(db, 'artifacts', appId, 'public', 'data', 'movimientos', movimiento.id);

      if (Object.keys(stockUpdates).length > 0) {
        batch.set(stockRef, stockUpdates, { merge: true });
      }

      const updatePayload = {
        items: nuevosItemsObj,
        fotos: fotosUrls,
        foto: deleteField(), // Normalizar campo legacy a arreglo `fotos`
        nota: nota.trim(),
        editadoPor: perfil.nombre,
        fechaEdicion: Date.now()
      };

      if (meta.esSalida) {
        updatePayload.motivoSalida = motivoSalida;
        updatePayload.origen = origenSalida.toUpperCase();
      }

      if (meta.esIngreso) {
        updatePayload.estadoRecepcion = estadoRecepcion;
        updatePayload.numeroFactura = numeroFactura.trim();
        updatePayload.proveedorFactura = proveedorFactura.trim();
        updatePayload.facturaUrl = facturaUrl || deleteField();
        updatePayload.facturaNombre = facturaNombre || deleteField();

        // Si tenía detalle de factura, sincronizamos recibidos si cambiaron las cantidades
        if (Array.isArray(movimiento.facturaDetalle) && movimiento.facturaDetalle.length > 0) {
          const restantePorKey = { ...nuevosItemsObj };
          const detalleActualizado = movimiento.facturaDetalle.map((det) => {
            const key = det.llaveCatalogo;
            if (!key || restantePorKey[key] === undefined) {
              return { ...det, cantidadRecibida: 0 };
            }
            const asignado = restantePorKey[key];
            delete restantePorKey[key];
            return { ...det, cantidadRecibida: asignado };
          });
          // Agregar cualquier producto nuevo añadido en la edición
          Object.entries(restantePorKey).forEach(([key, qty]) => {
            detalleActualizado.push({
              descripcionFactura: key.replace('|', ' - '),
              llaveCatalogo: key,
              cantidadFacturada: qty,
              cantidadRecibida: qty
            });
          });
          updatePayload.facturaDetalle = detalleActualizado;
        }
      }

      batch.update(movRef, updatePayload);
      await batch.commit();

      if (typeof onUpdated === 'function') {
        const localPatch = {
          items: nuevosItemsObj,
          fotos: fotosUrls,
          foto: undefined,
          nota: nota.trim(),
          editadoPor: perfil.nombre,
          fechaEdicion: updatePayload.fechaEdicion
        };
        if (meta.esSalida) {
          localPatch.motivoSalida = motivoSalida;
          localPatch.origen = origenSalida.toUpperCase();
        }
        if (meta.esIngreso) {
          localPatch.estadoRecepcion = estadoRecepcion;
          localPatch.numeroFactura = numeroFactura.trim();
          localPatch.proveedorFactura = proveedorFactura.trim();
          localPatch.facturaUrl = facturaUrl || '';
          localPatch.facturaNombre = facturaNombre || '';
          if (updatePayload.facturaDetalle) {
            localPatch.facturaDetalle = updatePayload.facturaDetalle;
          }
        }
        onUpdated(movimiento.id, localPatch);
      }

      loggear(
        'MOVIMIENTO_EDITADO',
        `${perfil.nombre} corrigió ${meta.tipo} (${movimiento.status}) del ${new Date(movimiento.fechaCreacion).toLocaleDateString('es-VE')}`
      );
      dialogs.alert(
        'Operación corregida exitosamente. El inventario y las evidencias quedaron actualizados.',
        'Cambios Guardados'
      );
      onClose();
    } catch (error) {
      console.error('Error al guardar edición:', error);
      dialogs.alert('Hubo un error al intentar guardar los cambios. Intenta nuevamente.', 'Error');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-3 md:p-4 z-[90] animate-in fade-in">
      <div className="bg-white dark:bg-slate-900 w-full max-w-2xl rounded-2xl md:rounded-3xl shadow-2xl flex flex-col overflow-hidden max-h-[92vh] border border-slate-200 dark:border-slate-700">
        {/* Encabezado */}
        <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50 dark:bg-slate-800/50">
          <div>
            <h2 className="text-lg md:text-xl font-black text-slate-800 dark:text-slate-100">
              Corregir {meta.esIngreso ? 'Ingreso' : meta.esSalida ? 'Salida (Daños/Merma)' : 'Traspaso'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Creado por {movimiento.creadoPor} · {new Date(movimiento.fechaCreacion).toLocaleString('es-VE')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full transition-colors text-slate-500"
          >
            <X size={20} />
          </button>
        </div>

        {/* Banner de impacto en inventario */}
        <div className="px-5 py-3 bg-sky-50 dark:bg-sky-900/30 border-b border-sky-100 dark:border-sky-800 flex items-start gap-2.5">
          <AlertCircle size={17} className="text-sky-600 dark:text-sky-400 mt-0.5 shrink-0" />
          <p className="text-xs font-semibold text-sky-900 dark:text-sky-200">{mensajeImpactoStock}</p>
        </div>

        {/* Contenido */}
        <div className="p-5 overflow-y-auto flex-1 space-y-5">
          {/* Opciones específicas de SALIDA */}
          {meta.esSalida && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-red-50/60 dark:bg-red-950/20 p-3.5 rounded-2xl border border-red-200 dark:border-red-900/50">
              <div>
                <label className="text-[10px] font-black uppercase text-red-700 dark:text-red-300 block mb-1 ml-1">
                  Almacén Origen
                </label>
                <select
                  value={origenSalida}
                  onChange={(e) => setOrigenSalida(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-red-200 dark:border-red-800 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-white outline-none"
                >
                  <option value="recepcion">Recepción</option>
                  <option value="envios">Envíos</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-black uppercase text-red-700 dark:text-red-300 block mb-1 ml-1">
                  Motivo de Salida
                </label>
                <select
                  value={motivoSalida}
                  onChange={(e) => setMotivoSalida(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-red-200 dark:border-red-800 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-white outline-none"
                >
                  {MOTIVOS_SALIDA.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Opciones específicas de INGRESO */}
          {meta.esIngreso && (
            <div className="bg-emerald-50/60 dark:bg-emerald-950/20 p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-900/50 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[10px] font-black uppercase text-emerald-700 dark:text-emerald-300 block mb-1 ml-1">
                    N° Factura
                  </label>
                  <input
                    type="text"
                    value={numeroFactura}
                    onChange={(e) => setNumeroFactura(e.target.value)}
                    placeholder="Opcional"
                    className="w-full p-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-white outline-none"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-emerald-700 dark:text-emerald-300 block mb-1 ml-1">
                    Proveedor
                  </label>
                  <input
                    type="text"
                    value={proveedorFactura}
                    onChange={(e) => setProveedorFactura(e.target.value)}
                    placeholder="Opcional"
                    className="w-full p-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-white outline-none"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-emerald-700 dark:text-emerald-300 block mb-1 ml-1">
                    Estado Recepción
                  </label>
                  <select
                    value={estadoRecepcion}
                    onChange={(e) => setEstadoRecepcion(e.target.value)}
                    className="w-full p-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-white outline-none"
                  >
                    <option value="COMPLETA">Completa</option>
                    <option value="INCOMPLETA">Incompleta</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {facturaUrl ? (
                  <div className="flex items-center gap-2 text-xs">
                    <a
                      href={facturaUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-bold text-emerald-700 dark:text-emerald-300 hover:underline flex items-center gap-1"
                    >
                      <FileText size={14} /> {facturaNombre || 'Ver Factura Adjunta'}
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setFacturaUrl('');
                        setFacturaNombre('');
                      }}
                      className="text-red-500 hover:text-red-700 font-black text-[11px]"
                    >
                      Quitar
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-slate-400 italic">Sin archivo de factura</span>
                )}

                <label className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer">
                  {subiendoFactura ? <Loader2 size={13} className="animate-spin" /> : <UploadCloud size={13} />}
                  {facturaUrl ? 'Reemplazar Factura' : 'Adjuntar Factura'}
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    className="hidden"
                    onChange={handleUploadFactura}
                    disabled={subiendoFactura}
                  />
                </label>
              </div>
            </div>
          )}

          {/* Líneas de Productos */}
          <div>
            <label className="text-[10px] uppercase tracking-widest font-black text-slate-500 mb-2 block">
              Productos y Cantidades
            </label>
            <div className="space-y-2.5">
              {lineas.map((linea, idx) => (
                <div key={idx} className="flex gap-2.5 items-center">
                  <select
                    value={linea.id}
                    onChange={(e) => actualizarLinea(idx, 'id', e.target.value)}
                    className="flex-1 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:border-sky-500 font-semibold text-xs md:text-sm"
                  >
                    <option value="">Selecciona un producto...</option>
                    {opcionesProductos.map((prod) => (
                      <option key={prod.id} value={prod.id}>
                        {prod.nombre}
                      </option>
                    ))}
                  </select>

                  <input
                    type="number"
                    min="1"
                    value={linea.qty}
                    onChange={(e) => actualizarLinea(idx, 'qty', e.target.value)}
                    className="w-20 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:border-sky-500 text-center font-black text-sm"
                  />

                  <button
                    type="button"
                    onClick={() => eliminarLinea(idx)}
                    className="p-2.5 text-red-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-xl transition-colors"
                    title="Eliminar producto"
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={agregarLinea}
              className="mt-3 w-full py-2.5 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl text-slate-500 hover:text-sky-600 hover:border-sky-300 flex items-center justify-center gap-2 font-bold text-xs uppercase tracking-wider transition-colors"
            >
              <Plus size={15} /> Agregar otro producto
            </button>
          </div>

          {/* Nota / Mensaje */}
          <div>
            <label className="text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1.5 flex items-center gap-1.5">
              <MessageSquare size={12} />
              {meta.esSalida ? 'Observación / Motivo del Daño o Merma *' : 'Observación / Nota'}
            </label>
            <textarea
              rows={2}
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              placeholder="Agrega o corrige la nota de esta operación..."
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none focus:border-sky-500 resize-none"
            />
          </div>

          {/* Evidencias Fotográficas */}
          <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2.5">
            <label className="text-[10px] uppercase tracking-widest font-black text-slate-500 block">
              Imágenes de Soporte ({fotosUrls.length})
            </label>
            <div className="flex flex-wrap gap-3 items-center">
              {fotosUrls.map((url, idx) => (
                <div key={idx} className="relative group">
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="w-12 h-12 bg-white dark:bg-slate-900 border-2 border-sky-300 dark:border-sky-700 text-sky-600 rounded-xl flex flex-col items-center justify-center shadow-sm hover:scale-105 transition-transform"
                    title={`Ver imagen ${idx + 1}`}
                  >
                    <Camera size={16} />
                    <span className="text-[8px] font-black">{idx + 1}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setFotosUrls((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 shadow-md"
                    title="Quitar imagen"
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}

              <label
                className="w-12 h-12 bg-sky-600 hover:bg-sky-700 text-white rounded-xl cursor-pointer flex items-center justify-center shadow-md transition-colors"
                title="Añadir imagen"
              >
                {subiendoFoto ? <Loader2 size={18} className="animate-spin" /> : <PlusCircle size={20} />}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleUploadFoto}
                  disabled={subiendoFoto}
                />
              </label>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={guardando}
            className="px-5 py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={guardarEdicion}
            disabled={guardando || subiendoFoto || subiendoFactura}
            className="px-6 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider text-white bg-sky-600 hover:bg-sky-700 shadow-md flex items-center gap-2 transition-all disabled:opacity-50"
          >
            {guardando ? (
              <>
                <Loader2 size={16} className="animate-spin" /> Guardando...
              </>
            ) : (
              <>
                <Save size={16} /> Guardar Cambios
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
