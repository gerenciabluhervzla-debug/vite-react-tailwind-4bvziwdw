import React, { useState, useMemo } from 'react';
import {
  Search,
  MapPin,
  X,
  Plus,
  Edit3,
  Trash2,
  Settings2,
  Lock,
  AlertTriangle,
  Check,
  Loader2,
  Save
} from 'lucide-react';
import { doc, setDoc } from 'firebase/firestore';
import {
  DEFAULT_ZONAS_DELIVERY,
  buscarZonasDelivery,
  detectarZonaDuplicada,
  ordenarZonasDelivery,
  getTarifasDisponibles,
  getColorBadgeTarifa
} from '../../utils/zonasDelivery';

export default function SelectorZonaDelivery({
  zonas = DEFAULT_ZONAS_DELIVERY,
  zonaSeleccionada = null,
  costoEnvio = '',
  onSeleccionarZona,
  onLimpiarZona,
  onCambiarCostoManual,
  esAdmin = false,
  perfil,
  db,
  appId,
  loggear,
  dialogs,
  compacto = false
}) {
  const listaZonas = Array.isArray(zonas) && zonas.length > 0 ? zonas : DEFAULT_ZONAS_DELIVERY;

  const [busqueda, setBusqueda] = useState('');
  const [filtroTarifa, setFiltroTarifa] = useState(null);
  const [mostrarLista, setMostrarLista] = useState(false);

  // Estado del modal de administración (solo Admin)
  const [modalAdminAbierto, setModalAdminAbierto] = useState(false);
  const [busquedaModal, setBusquedaModal] = useState('');
  const [filtroTarifaModal, setFiltroTarifaModal] = useState(null);
  const [editandoId, setEditandoId] = useState(null);
  const [formNombre, setFormNombre] = useState('');
  const [formPrecio, setFormPrecio] = useState('');
  const [formAlias, setFormAlias] = useState('');
  const [guardandoModal, setGuardandoModal] = useState(false);

  const tarifas = useMemo(() => getTarifasDisponibles(listaZonas), [listaZonas]);

  const resultadosBusqueda = useMemo(
    () => buscarZonasDelivery(listaZonas, busqueda, filtroTarifa),
    [listaZonas, busqueda, filtroTarifa]
  );

  const resultadosModal = useMemo(
    () => buscarZonasDelivery(listaZonas, busquedaModal, filtroTarifaModal),
    [listaZonas, busquedaModal, filtroTarifaModal]
  );

  const zonaDuplicada = useMemo(
    () => detectarZonaDuplicada(listaZonas, formNombre, editandoId),
    [listaZonas, formNombre, editandoId]
  );

  const abrirModalAdmin = (nombreInicial = '') => {
    if (!esAdmin) return;
    setEditandoId(null);
    setFormNombre(nombreInicial);
    setFormPrecio('');
    setFormAlias('');
    setBusquedaModal('');
    setFiltroTarifaModal(null);
    setModalAdminAbierto(true);
  };

  const iniciarEdicionZona = (z) => {
    setEditandoId(z.id);
    setFormNombre(z.nombre || '');
    setFormPrecio(String(z.precio || ''));
    setFormAlias(z.alias || '');
  };

  const cancelarEdicionZona = () => {
    setEditandoId(null);
    setFormNombre('');
    setFormPrecio('');
    setFormAlias('');
  };

  const persistirZonasFirestore = async (nuevaLista, detalleLog) => {
    if (!db || !appId) {
      dialogs?.alert('No hay conexión activa con Firebase para guardar el tarifario.', 'Sin Conexión');
      return false;
    }
    setGuardandoModal(true);
    try {
      const ordenadas = ordenarZonasDelivery(nuevaLista);
      await setDoc(
        doc(db, 'artifacts', appId, 'public', 'data', 'config', 'zonas_delivery'),
        {
          zonas: ordenadas,
          ultimaActualizacion: Date.now(),
          actualizadoPor: perfil?.nombre || 'Admin'
        },
        { merge: true }
      );
      if (typeof loggear === 'function') {
        loggear('ZONAS_DELIVERY_ACTUALIZADAS', detalleLog);
      }
      return true;
    } catch (err) {
      console.error('Error guardando zonas delivery:', err);
      dialogs?.alert('Ocurrió un error al guardar el tarifario de Delivery.', 'Error');
      return false;
    } finally {
      setGuardandoModal(false);
    }
  };

  const handleGuardarZonaAdmin = async (e) => {
    e.preventDefault();
    if (!esAdmin || guardandoModal) return;

    const nombreLimpio = formNombre.trim();
    const precioNum = parseFloat(String(formPrecio).replace(',', '.'));
    const aliasLimpio = formAlias.trim();

    if (nombreLimpio.length < 2) {
      return dialogs?.alert('Escribe un nombre válido para la zona.', 'Nombre Requerido');
    }
    if (!Number.isFinite(precioNum) || precioNum <= 0) {
      return dialogs?.alert('Ingresa una tarifa en dólares ($) mayor a 0.', 'Tarifa Inválida');
    }
    if (zonaDuplicada) {
      return dialogs?.alert(
        `Ya existe una zona igual o equivalente: "${zonaDuplicada.nombre}" ($${zonaDuplicada.precio}). Edita la existente en lugar de duplicarla.`,
        'Zona Duplicada'
      );
    }

    let nuevaLista;
    let detalleLog;
    let zonaGuardada;

    if (editandoId) {
      zonaGuardada = {
        id: editandoId,
        nombre: nombreLimpio,
        precio: precioNum,
        alias: aliasLimpio
      };
      nuevaLista = listaZonas.map((z) => (z.id === editandoId ? zonaGuardada : z));
      detalleLog = `${perfil?.nombre || 'Admin'} actualizó zona delivery "${nombreLimpio}" a $${precioNum}`;
    } else {
      const slug = nombreLimpio
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 28);
      zonaGuardada = {
        id: `z_${slug || 'zona'}_${Date.now().toString(36).slice(-4)}`,
        nombre: nombreLimpio,
        precio: precioNum,
        alias: aliasLimpio
      };
      nuevaLista = [...listaZonas, zonaGuardada];
      detalleLog = `${perfil?.nombre || 'Admin'} agregó zona delivery "${nombreLimpio}" ($${precioNum})`;
    }

    const ok = await persistirZonasFirestore(nuevaLista, detalleLog);
    if (ok) {
      // Si el usuario estaba editando la zona actualmente seleccionada, sincronizar su precio
      if (zonaSeleccionada && zonaSeleccionada.id === zonaGuardada.id && onSeleccionarZona) {
        onSeleccionarZona(zonaGuardada);
      }
      cancelarEdicionZona();
    }
  };

  const handleEliminarZonaAdmin = (zona) => {
    if (!esAdmin || guardandoModal) return;
    const confirmar = async () => {
      const nuevaLista = listaZonas.filter((z) => z.id !== zona.id);
      const ok = await persistirZonasFirestore(
        nuevaLista,
        `${perfil?.nombre || 'Admin'} eliminó la zona delivery "${zona.nombre}" ($${zona.precio})`
      );
      if (ok && zonaSeleccionada?.id === zona.id && onLimpiarZona) {
        onLimpiarZona();
      }
      if (ok && editandoId === zona.id) {
        cancelarEdicionZona();
      }
    };

    if (dialogs?.confirm) {
      dialogs.confirm(
        `¿Seguro que deseas eliminar la zona "${zona.nombre}" ($${zona.precio}) del tarifario?`,
        confirmar,
        'Eliminar Zona Delivery'
      );
    } else {
      confirmar();
    }
  };

  const elegirZona = (zona) => {
    setBusqueda('');
    setFiltroTarifa(null);
    setMostrarLista(false);
    if (onSeleccionarZona) onSeleccionarZona(zona);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[10px] font-black uppercase text-fuchsia-700 dark:text-fuchsia-300 flex items-center gap-1 ml-0.5">
          <MapPin size={12} /> Zona y Tarifa de Delivery
        </label>
        {esAdmin && (
          <button
            type="button"
            onClick={() => abrirModalAdmin(busqueda.trim())}
            className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-lg bg-fuchsia-100 hover:bg-fuchsia-200 dark:bg-fuchsia-900/40 dark:hover:bg-fuchsia-900/60 text-fuchsia-800 dark:text-fuchsia-200 border border-fuchsia-200 dark:border-fuchsia-800 inline-flex items-center gap-1 transition-colors"
            title="Solo Admin: agregar, editar o eliminar zonas del tarifario"
          >
            <Settings2 size={11} /> Gestionar Zonas
          </button>
        )}
      </div>

      {zonaSeleccionada ? (
        <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border-2 border-fuchsia-300 dark:border-fuchsia-700 shadow-sm space-y-2 animate-in fade-in">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-black text-xs sm:text-sm text-slate-800 dark:text-slate-100 flex items-center gap-1.5 truncate">
                <MapPin size={14} className="text-fuchsia-600 shrink-0" />
                <span className="truncate">{zonaSeleccionada.nombre}</span>
              </div>
              <div className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1 mt-0.5">
                <Lock size={10} /> Tarifa oficial protegida contra errores
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg border text-sm font-black shrink-0 ${getColorBadgeTarifa(
                zonaSeleccionada.precio
              )}`}
            >
              ${zonaSeleccionada.precio}
            </span>
          </div>

          <div className="flex justify-end pt-1 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                if (onLimpiarZona) onLimpiarZona();
                setMostrarLista(true);
              }}
              className="text-[11px] font-bold text-fuchsia-700 dark:text-fuchsia-300 hover:underline inline-flex items-center gap-1"
            >
              <X size={12} /> Cambiar zona o usar monto manual
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* Buscador rápido de zona */}
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-fuchsia-400 pointer-events-none"
            />
            <input
              type="text"
              value={busqueda}
              onChange={(e) => {
                setBusqueda(e.target.value);
                setMostrarLista(true);
              }}
              onFocus={() => setMostrarLista(true)}
              onBlur={() => setTimeout(() => setMostrarLista(false), 220)}
              placeholder="Buscar zona (ej: Chacao, Televen, Hatillo, Cafetal)..."
              className={`w-full pl-9 pr-8 ${
                compacto ? 'py-2 text-xs' : 'py-2.5 text-sm'
              } rounded-xl border-2 border-fuchsia-200 dark:border-fuchsia-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-white font-bold outline-none focus:border-fuchsia-500 transition-colors`}
            />
            {busqueda && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setBusqueda('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X size={14} />
              </button>
            )}

            {/* Desplegable predictivo de zonas */}
            {mostrarLista && (
              <div className="absolute z-30 left-0 right-0 mt-1.5 bg-white dark:bg-slate-900 border-2 border-fuchsia-200 dark:border-fuchsia-800 rounded-2xl shadow-2xl overflow-hidden animate-in fade-in">
                {/* Chips rápidos por tarifa */}
                <div className="p-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-100 dark:border-slate-700 flex items-center gap-1 overflow-x-auto">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setFiltroTarifa(null)}
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0 transition-colors ${
                      filtroTarifa === null
                        ? 'bg-fuchsia-600 text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-500 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Todas ({listaZonas.length})
                  </button>
                  {tarifas.map((tar) => (
                    <button
                      key={tar}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setFiltroTarifa(filtroTarifa === tar ? null : tar)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0 transition-colors ${
                        filtroTarifa === tar
                          ? 'bg-fuchsia-600 text-white'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-fuchsia-400'
                      }`}
                    >
                      ${tar}
                    </button>
                  ))}
                </div>

                {resultadosBusqueda.length > 0 ? (
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {resultadosBusqueda.slice(0, 45).map((z) => (
                      <button
                        key={z.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => elegirZona(z)}
                        className="w-full px-3 py-2 text-left hover:bg-fuchsia-50 dark:hover:bg-fuchsia-950/40 flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                            {z.nombre}
                          </div>
                          {z.alias && (
                            <div className="text-[10px] text-slate-400 truncate">Ref: {z.alias}</div>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-xs font-black shrink-0 ${getColorBadgeTarifa(
                            z.precio
                          )}`}
                        >
                          ${z.precio}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="p-3.5 text-center space-y-2">
                    <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
                      No se encontró &ldquo;{busqueda}&rdquo; en el tarifario oficial.
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Puedes colocar el monto manualmente abajo sin problema.
                    </div>
                    {esAdmin && busqueda.trim().length >= 2 && (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setMostrarLista(false);
                          abrirModalAdmin(busqueda.trim());
                        }}
                        className="px-3 py-1.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-700 text-white font-black text-[11px] inline-flex items-center gap-1 shadow-sm"
                      >
                        <Plus size={13} /> Agregar &ldquo;{busqueda.trim()}&rdquo; al tarifario
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Respaldo de monto manual cuando la zona no está listada */}
          <div>
            <label className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-1 ml-1">
              ¿Zona fuera de la lista? Coloca el monto manual ($):
            </label>
            <div className="relative flex items-center">
              <span className="absolute left-3 text-xs font-black text-fuchsia-500">$</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={costoEnvio}
                onChange={(e) => onCambiarCostoManual && onCambiarCostoManual(e.target.value)}
                placeholder="Ej: 3"
                className="w-full pl-7 pr-3 py-2 rounded-xl border border-fuchsia-200 dark:border-fuchsia-800 bg-white dark:bg-slate-900 text-sm font-black text-slate-800 dark:text-white outline-none focus:border-fuchsia-500"
              />
            </div>
          </div>
        </div>
      )}

      {/* MODAL ADMINISTRACIÓN DE ZONAS (SOLO ADMIN) */}
      {esAdmin && modalAdminAbierto && (
        <div className="fixed inset-0 z-[220] bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-3 md:p-4 animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col max-h-[90vh] overflow-hidden">
            {/* Header */}
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 bg-fuchsia-50/70 dark:bg-fuchsia-950/30 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <MapPin size={20} className="text-fuchsia-600" />
                  Tarifario de Zonas Delivery ({listaZonas.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                  Solo Administrador · Los cambios se sincronizan al instante con todo Ventas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !guardandoModal && setModalAdminAbierto(false)}
                className="p-2 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-full"
              >
                <X size={20} />
              </button>
            </div>

            {/* Formulario Agregar / Editar Zona */}
            <form
              onSubmit={handleGuardarZonaAdmin}
              className="p-4 md:p-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black uppercase tracking-wider text-fuchsia-700 dark:text-fuchsia-300">
                  {editandoId ? '✏️ Editando Zona Existente' : '➕ Agregar Nueva Zona'}
                </span>
                {editandoId && (
                  <button
                    type="button"
                    onClick={cancelarEdicionZona}
                    className="text-[11px] font-bold text-slate-500 hover:text-slate-700 underline"
                  >
                    Cancelar edición
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-5">
                  <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">
                    Nombre de la Zona *
                  </label>
                  <input
                    type="text"
                    value={formNombre}
                    onChange={(e) => setFormNombre(e.target.value)}
                    placeholder="Ej: Las Palmas"
                    className="w-full p-2.5 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold outline-none focus:border-fuchsia-500 dark:text-white"
                    required
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">
                    Tarifa ($) *
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={formPrecio}
                    onChange={(e) => setFormPrecio(e.target.value)}
                    placeholder="Ej: 4"
                    className="w-full p-2.5 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-black outline-none focus:border-fuchsia-500 dark:text-white"
                    required
                  />
                </div>
                <div className="sm:col-span-5">
                  <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">
                    Alias / Referencias (opcional)
                  </label>
                  <input
                    type="text"
                    value={formAlias}
                    onChange={(e) => setFormAlias(e.target.value)}
                    placeholder="Ej: Cerca de Televen, CC..."
                    className="w-full p-2.5 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold outline-none focus:border-fuchsia-500 dark:text-white"
                  />
                </div>
              </div>

              {zonaDuplicada && (
                <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 p-2.5 rounded-xl text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle size={15} className="text-amber-600 shrink-0" />
                    <span>
                      Ya existe una zona equivalente:{' '}
                      <strong>
                        {zonaDuplicada.nombre} (${zonaDuplicada.precio})
                      </strong>
                      .
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => iniciarEdicionZona(zonaDuplicada)}
                    className="text-[11px] font-black text-amber-800 dark:text-amber-300 underline shrink-0"
                  >
                    Editar esa
                  </button>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={guardandoModal || Boolean(zonaDuplicada)}
                  className="px-4 py-2 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white font-black text-xs inline-flex items-center gap-1.5 shadow-sm transition-colors"
                >
                  {guardandoModal ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : editandoId ? (
                    <Save size={14} />
                  ) : (
                    <Plus size={14} />
                  )}
                  {editandoId ? 'Guardar Cambios' : 'Agregar Zona'}
                </button>
              </div>
            </form>

            {/* Buscador + Listado editable */}
            <div className="p-4 flex flex-col gap-3 flex-1 min-h-0 overflow-hidden">
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="text"
                    value={busquedaModal}
                    onChange={(e) => setBusquedaModal(e.target.value)}
                    placeholder="Filtrar zonas guardadas..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold outline-none focus:border-fuchsia-500 dark:text-white"
                  />
                </div>
                <div className="flex items-center gap-1 overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setFiltroTarifaModal(null)}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black shrink-0 ${
                      filtroTarifaModal === null
                        ? 'bg-slate-800 text-white dark:bg-fuchsia-600'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Todas
                  </button>
                  {tarifas.map((tar) => (
                    <button
                      key={tar}
                      type="button"
                      onClick={() =>
                        setFiltroTarifaModal(filtroTarifaModal === tar ? null : tar)
                      }
                      className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black shrink-0 ${
                        filtroTarifaModal === tar
                          ? 'bg-fuchsia-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      ${tar}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl">
                {resultadosModal.length === 0 ? (
                  <div className="p-8 text-center text-xs font-bold text-slate-400">
                    No se encontraron zonas con ese filtro.
                  </div>
                ) : (
                  resultadosModal.map((z) => (
                    <div
                      key={z.id}
                      className={`px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                        editandoId === z.id
                          ? 'bg-fuchsia-50 dark:bg-fuchsia-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                          <span className="truncate">{z.nombre}</span>
                          {editandoId === z.id && (
                            <span className="text-[9px] font-black uppercase bg-fuchsia-600 text-white px-1.5 py-0.5 rounded">
                              Editando
                            </span>
                          )}
                        </div>
                        {z.alias && (
                          <div className="text-[10px] text-slate-400 truncate">
                            Alias: {z.alias}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-md border text-xs font-black ${getColorBadgeTarifa(
                            z.precio
                          )}`}
                        >
                          ${z.precio}
                        </span>
                        <button
                          type="button"
                          onClick={() => iniciarEdicionZona(z)}
                          className="p-1.5 rounded-lg text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-900/30 transition-colors"
                          title="Editar zona o tarifa"
                        >
                          <Edit3 size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEliminarZonaAdmin(z)}
                          disabled={guardandoModal}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors disabled:opacity-40"
                          title="Eliminar zona"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="p-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex justify-between items-center text-[11px] text-slate-500">
              <span>Mostrando {resultadosModal.length} de {listaZonas.length} zonas</span>
              <button
                type="button"
                onClick={() => setModalAdminAbierto(false)}
                className="px-4 py-1.5 rounded-xl bg-slate-800 dark:bg-slate-700 text-white font-bold text-xs inline-flex items-center gap-1"
              >
                <Check size={14} /> Listo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
