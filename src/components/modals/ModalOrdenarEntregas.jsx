import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Save,
  RotateCcw,
  Clock,
  Store,
  Bike,
  CheckCircle,
  Loader2,
  CalendarDays
} from 'lucide-react';
import { doc, writeBatch, deleteField } from 'firebase/firestore';
import {
  normalizarTipoDespacho,
  ordenarGrupoPedidos,
  reordenarListaPosicion,
  ordenarPorEntregaReal,
  isoToDdmmyyyy
} from '../../utils/numeracion';

function getHoyCaracasIso() {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Caracas' }));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatHoraCorta(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString('es-VE', {
      timeZone: 'America/Caracas',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return new Date(ts).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' });
  }
}

export default function ModalOrdenarEntregas({
  isOpen,
  onClose,
  pedidos = [],
  fechaInicialIso,
  tipoInicial = 'Tienda',
  pedidoDestacadoId = null,
  incluirPendientesInicial = false,
  db,
  appId,
  perfil,
  loggear,
  dialogs
}) {
  const [tipo, setTipo] = useState(normalizarTipoDespacho(tipoInicial) === 'Delivery' ? 'Delivery' : 'Tienda');
  const [fechaIso, setFechaIso] = useState(fechaInicialIso || getHoyCaracasIso());
  const [incluirPendientes, setIncluirPendientes] = useState(Boolean(incluirPendientesInicial));
  const [listaOrdenada, setListaOrdenada] = useState([]);
  const [hayCambios, setHayCambios] = useState(false);
  const [guardando, setGuardando] = useState(false);

  // Sincronizar filtros cuando el modal se abre desde un pedido específico
  useEffect(() => {
    if (!isOpen) return;
    setTipo(normalizarTipoDespacho(tipoInicial) === 'Delivery' ? 'Delivery' : 'Tienda');
    setFechaIso(fechaInicialIso || getHoyCaracasIso());
    setIncluirPendientes(Boolean(incluirPendientesInicial));
    setHayCambios(false);
  }, [isOpen, fechaInicialIso, tipoInicial, incluirPendientesInicial]);

  const fechaDDMM = useMemo(() => isoToDdmmyyyy(fechaIso), [fechaIso]);

  const pedidosDelGrupoBase = useMemo(() => {
    if (!isOpen || !fechaDDMM) return [];
    const filtrados = pedidos.filter((p) => {
      if (!p || !p.id || p.esPublico || p.esAbono) return false;
      if (p.status === 'Anulado' || p.status === 'Rechazado') return false;
      if (!incluirPendientes && p.status === 'Pendiente') return false;
      if (normalizarTipoDespacho(p.tipoDespacho) !== tipo) return false;
      return p.fechaDespacho === fechaDDMM;
    });
    return ordenarGrupoPedidos(filtrados);
  }, [isOpen, pedidos, tipo, fechaDDMM, incluirPendientes]);

  useEffect(() => {
    setListaOrdenada(pedidosDelGrupoBase);
    setHayCambios(false);
  }, [pedidosDelGrupoBase]);

  if (!isOpen) return null;

  const tieneAlgunoManual = listaOrdenada.some(
    (p) => Number.isFinite(Number(p.ordenEntrega)) && Number(p.ordenEntrega) >= 1
  );

  const moverItem = (idxOrigen, nuevaPos1Based) => {
    const nueva = reordenarListaPosicion(listaOrdenada, idxOrigen, nuevaPos1Based);
    setListaOrdenada(nueva);
    setHayCambios(true);
  };

  const aplicarOrdenHoraEntregaReal = () => {
    if (listaOrdenada.length <= 1) return;
    const nueva = ordenarPorEntregaReal(listaOrdenada);
    setListaOrdenada(nueva);
    setHayCambios(true);
  };

  const guardarNuevoOrden = async () => {
    if (guardando || listaOrdenada.length === 0) return;
    if (!db || !appId) {
      return dialogs?.alert?.('Sin conexión activa con Firebase.', 'Error');
    }

    setGuardando(true);
    try {
      const batch = writeBatch(db);
      const ahora = Date.now();
      const autor = perfil?.nombre || 'Administración';

      listaOrdenada.forEach((p, idx) => {
        const ref = doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', p.id);
        batch.update(ref, {
          ordenEntrega: idx + 1,
          ordenEntregaActualizadoPor: autor,
          fechaOrdenEntrega: ahora
        });
      });

      await batch.commit();

      const resumenLog = listaOrdenada
        .slice(0, 6)
        .map((p, idx) => `#${idx + 1} ${p.clienteNombre}`)
        .join(', ');
      if (typeof loggear === 'function') {
        loggear(
          'ORDEN_ENTREGAS_ACTUALIZADO',
          `${autor} reordenó ${listaOrdenada.length} entregas (${tipo} - ${fechaDDMM}): ${resumenLog}${listaOrdenada.length > 6 ? '...' : ''}`
        );
      }
      setHayCambios(false);
      dialogs?.alert?.(
        `El orden y la numeración de ${listaOrdenada.length} pedido(s) de ${tipo} (${fechaDDMM}) se actualizaron en Panel Admin, Recepción y Ventas.`,
        'Orden Actualizado'
      );
      onClose();
    } catch (err) {
      console.error('Error guardando orden de entregas:', err);
      dialogs?.alert?.('Ocurrió un error al guardar el orden en Firebase.', 'Error');
    } finally {
      setGuardando(false);
    }
  };

  const restaurarOrdenAutomatico = () => {
    if (guardando || listaOrdenada.length === 0) return;
    const ejecutar = async () => {
      setGuardando(true);
      try {
        const batch = writeBatch(db);
        listaOrdenada.forEach((p) => {
          const ref = doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', p.id);
          batch.update(ref, {
            ordenEntrega: deleteField(),
            ordenEntregaActualizadoPor: deleteField(),
            fechaOrdenEntrega: deleteField()
          });
        });
        await batch.commit();
        if (typeof loggear === 'function') {
          loggear(
            'ORDEN_ENTREGAS_RESTAURADO',
            `${perfil?.nombre || 'Administración'} restauró el orden automático (${tipo} - ${fechaDDMM})`
          );
        }
        setHayCambios(false);
        dialogs?.alert?.(
          `Se restauró la numeración cronológica automática para ${tipo} (${fechaDDMM}).`,
          'Orden Restaurado'
        );
      } catch (err) {
        console.error('Error restaurando orden automático:', err);
        dialogs?.alert?.('Error al restaurar el orden automático.', 'Error');
      } finally {
        setGuardando(false);
      }
    };

    if (dialogs?.confirm) {
      dialogs.confirm(
        `¿Deseas eliminar la numeración manual de ${tipo} (${fechaDDMM}) y volver al orden cronológico automático?`,
        ejecutar,
        'Restaurar Orden Automático'
      );
    } else {
      ejecutar();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[260] bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-3 md:p-4 animate-in fade-in"
      onClick={(e) => e.target === e.currentTarget && !guardando && onClose()}
    >
      <div className="bg-white dark:bg-slate-900 w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col max-h-[90vh] overflow-hidden">
        {/* Encabezado */}
        <div className="p-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <ArrowUpDown size={20} className="text-purple-600 dark:text-purple-400" />
              Ajustar Número y Orden de Entregas
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
              Reordena los pedidos según cómo fueron entregados realmente. Se sincroniza con Admin, Recepción y Ventas.
            </p>
          </div>
          <button
            type="button"
            onClick={() => !guardando && onClose()}
            className="p-2 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Filtros de Tipo y Fecha */}
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3 bg-white dark:bg-slate-900">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-6">
              <label className="text-[10px] font-black uppercase text-slate-500 ml-1 mb-1 block">
                Modalidad de Entrega
              </label>
              <div className="grid grid-cols-2 gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setTipo('Tienda')}
                  className={`py-2 px-3 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-all ${
                    tipo === 'Tienda'
                      ? 'bg-purple-600 text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                  }`}
                >
                  <Store size={14} /> Tienda
                </button>
                <button
                  type="button"
                  onClick={() => setTipo('Delivery')}
                  className={`py-2 px-3 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-all ${
                    tipo === 'Delivery'
                      ? 'bg-fuchsia-600 text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                  }`}
                >
                  <Bike size={14} /> Delivery
                </button>
              </div>
            </div>

            <div className="sm:col-span-6">
              <label className="text-[10px] font-black uppercase text-slate-500 ml-1 mb-1 flex items-center gap-1">
                <CalendarDays size={12} /> Fecha Pautada de Entrega
              </label>
              <input
                type="date"
                value={fechaIso}
                onChange={(e) => setFechaIso(e.target.value)}
                className="w-full p-2.5 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-black outline-none focus:border-purple-500 dark:text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={incluirPendientes}
                onChange={(e) => setIncluirPendientes(e.target.checked)}
                className="w-4 h-4 accent-purple-600 rounded"
              />
              Incluir pedidos pendientes de validar
            </label>

            <div className="flex flex-wrap gap-2">
              {listaOrdenada.length > 1 && (
                <button
                  type="button"
                  onClick={aplicarOrdenHoraEntregaReal}
                  className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-900/30 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-black inline-flex items-center gap-1.5 transition-colors"
                  title="Ordena primero los entregados según la hora exacta en que Recepción marcó la entrega"
                >
                  <Clock size={13} /> Por hora real de entrega
                </button>
              )}
              {tieneAlgunoManual && (
                <button
                  type="button"
                  onClick={restaurarOrdenAutomatico}
                  disabled={guardando}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-40"
                >
                  <RotateCcw size={13} /> Restaurar automático
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Lista Reordenable */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-slate-50/50 dark:bg-slate-950/30">
          {listaOrdenada.length === 0 ? (
            <div className="p-10 text-center text-slate-400 font-bold text-sm border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl">
              No hay pedidos de <strong>{tipo}</strong> pautados para el <strong>{fechaDDMM || 'día seleccionado'}</strong>.
              {!incluirPendientes && (
                <div className="text-xs font-normal mt-1">
                  Si el pedido aún no está validado, marca &ldquo;Incluir pedidos pendientes de validar&rdquo;.
                </div>
              )}
            </div>
          ) : (
            listaOrdenada.map((p, idx) => {
              const esDestacado = pedidoDestacadoId && p.id === pedidoDestacadoId;
              const esDespachado = p.status === 'Despachado';
              const esPendiente = p.status === 'Pendiente';
              const posActual = idx + 1;

              return (
                <div
                  key={p.id}
                  className={`p-3.5 rounded-2xl border-2 transition-all flex items-center gap-3 ${
                    esDestacado
                      ? 'bg-purple-50 dark:bg-purple-950/40 border-purple-400 dark:border-purple-600 shadow-sm'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {/* Selector directo de número (1..N) */}
                  <div className="flex flex-col items-center shrink-0">
                    <label className="text-[9px] font-black uppercase text-slate-400 mb-0.5">N°</label>
                    <select
                      value={posActual}
                      onChange={(e) => moverItem(idx, Number(e.target.value))}
                      aria-label={`Número de entrega para ${p.clienteNombre}`}
                      className={`w-14 py-1.5 px-1 rounded-xl border-2 text-center font-black text-sm outline-none cursor-pointer ${
                        tipo === 'Delivery'
                          ? 'bg-fuchsia-50 dark:bg-fuchsia-900/40 border-fuchsia-300 dark:border-fuchsia-700 text-fuchsia-800 dark:text-fuchsia-200'
                          : 'bg-purple-50 dark:bg-purple-900/40 border-purple-300 dark:border-purple-700 text-purple-800 dark:text-purple-200'
                      }`}
                    >
                      {listaOrdenada.map((_, nIdx) => (
                        <option key={nIdx + 1} value={nIdx + 1}>
                          #{nIdx + 1}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Info del Pedido */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center flex-wrap gap-1.5">
                      <span className="font-black text-sm text-slate-800 dark:text-slate-100 truncate">
                        {p.clienteNombre}
                      </span>
                      <span
                        className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full border ${
                          esDespachado
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-800'
                            : esPendiente
                              ? 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800'
                              : 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-900/40 dark:text-sky-300 dark:border-sky-800'
                        }`}
                      >
                        {esDespachado ? 'Entregado' : p.status}
                      </span>
                      {Number.isFinite(Number(p.ordenEntrega)) && Number(p.ordenEntrega) >= 1 && (
                        <span className="text-[9px] font-bold bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300 px-1.5 py-0.5 rounded">
                          Manual
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5 mt-1 font-medium">
                      <span>Creado: {formatHoraCorta(p.fechaCreacion)}</span>
                      {p.tipoDespacho === 'Delivery' && p.deliveryHora && (
                        <span className="text-fuchsia-600 dark:text-fuchsia-400 font-bold">
                          Hora pautada: {p.deliveryHora}
                        </span>
                      )}
                      {p.retiroNombre && (
                        <span className="truncate">Retira: {p.retiroNombre}</span>
                      )}
                      {esDespachado && p.fechaEntregaFisica && (
                        <span className="text-emerald-700 dark:text-emerald-400 font-black inline-flex items-center gap-0.5">
                          <CheckCircle size={11} /> Entregado: {formatHoraCorta(p.fechaEntregaFisica)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Flechas rápidas Subir / Bajar */}
                  <div className="flex flex-col gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => moverItem(idx, posActual - 1)}
                      disabled={idx === 0}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-purple-100 dark:bg-slate-700 dark:hover:bg-purple-900/40 text-slate-600 dark:text-slate-200 hover:text-purple-700 disabled:opacity-30 transition-colors"
                      title="Subir posición"
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => moverItem(idx, posActual + 1)}
                      disabled={idx === listaOrdenada.length - 1}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-purple-100 dark:bg-slate-700 dark:hover:bg-purple-900/40 text-slate-600 dark:text-slate-200 hover:text-purple-700 disabled:opacity-30 transition-colors"
                      title="Bajar posición"
                    >
                      <ArrowDown size={15} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pie con Guardar */}
        <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            {hayCambios
              ? '⚠️ Tienes cambios de numeración pendientes por guardar.'
              : `${listaOrdenada.length} entrega(s) de ${tipo} el ${fechaDDMM}`}
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={guardando}
              className="px-4 py-2.5 rounded-xl font-bold text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={guardarNuevoOrden}
              disabled={guardando || listaOrdenada.length === 0}
              className="px-5 py-2.5 rounded-xl font-black text-xs bg-purple-600 hover:bg-purple-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white shadow-md flex items-center gap-1.5 transition-colors"
            >
              {guardando ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              Guardar Orden
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
