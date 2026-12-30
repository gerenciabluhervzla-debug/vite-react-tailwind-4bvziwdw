import React, { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from 'react';
import {
  signInWithPopup, signOut, onAuthStateChanged, signInAnonymously
} from 'firebase/auth';
import {
  collection, addDoc, onSnapshot, updateDoc, doc, setDoc, query, orderBy, limit,
  where, getDocs
} from 'firebase/firestore';
import {
  ShoppingCart, CheckSquare, Truck, Loader2, Archive, LogOut, ShieldCheck, Users,
  FileText, FileSpreadsheet, Store, Moon, Sun, Menu, X, Inbox, UserSquare, Briefcase,
  PanelLeftClose, PanelLeftOpen
} from 'lucide-react';

import { auth, db, googleProvider, appId } from './config/firebase';
import { BRAND_LOGO, ROLES, DEFAULT_CATALOGO } from './config/constants';
import { TabButton, ViewSkeleton } from './components/ui';
import GlobalDialog from './components/modals/GlobalDialog';
import VistaImpresion from './components/print/VistaImpresion';
import { DEFAULT_ZONAS_DELIVERY } from './utils/zonasDelivery';

// Code-splitting: cada módulo se descarga solo cuando el usuario accede a él
const PublicPortal = lazy(() => import('./views/PublicPortal'));
const PanelVentas = lazy(() => import('./views/PanelVentas'));
const PanelAdmin = lazy(() => import('./views/PanelAdmin'));
const PanelDespacho = lazy(() => import('./views/PanelDespacho'));
const PanelRecepcion = lazy(() => import('./views/PanelRecepcion'));
const PanelClientes = lazy(() => import('./views/PanelClientes'));
const PanelConsignaciones = lazy(() => import('./views/PanelConsignaciones'));
const PanelReportes = lazy(() => import('./views/PanelReportes'));
const PanelInventario = lazy(() => import('./views/inventario/PanelInventario'));
const PanelUsuarios = lazy(() => import('./views/PanelUsuarios'));
const PanelLogs = lazy(() => import('./views/PanelLogs'));

const TAB_TITLES = {
  ventas: 'Ventas y Web',
  consignaciones: 'Consignaciones',
  admin: 'Admin y Pagos',
  despacho: 'Despacho Nacional',
  recepcion: 'Recepción (Tienda y Delivery)',
  clientes: 'CRM Clientes',
  reportes: 'Reportes Financieros',
  inventario: 'Inventario Dual y Kardex',
  usuarios: 'Gestión de Usuarios',
  logs: 'Auditoría del Sistema'
};

function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'BL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function getCaracasDateInfo() {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Caracas' }));
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return {
    todayStr: `${dd}/${mm}/${yyyy}`,
    todayLocaleVE: now.toLocaleDateString('es-VE'),
    timeHoy: new Date(yyyy, now.getMonth(), now.getDate()).getTime()
  };
}

export default function App() {
  const [user, setUser] = useState(null);
  const [userProfile, setUserProfile] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);

  const [pedidos, setPedidos] = useState([]);
  const [catalogo, setCatalogo] = useState(DEFAULT_CATALOGO);
  const [stockInventario, setStockInventario] = useState({});
  const [notasInventario, setNotasInventario] = useState({});
  const [movimientos, setMovimientos] = useState([]);
  const [usuarios, setUsuarios] = useState([]);
  const [configGral, setConfigGral] = useState({ tasaDia: 1 });
  const [zonasDelivery, setZonasDelivery] = useState(DEFAULT_ZONAS_DELIVERY);
  const [logs, setLogs] = useState([]);

  const [activeTab, setActiveTab] = useState('ventas');
  const [darkMode, setDarkMode] = useState(() => {
    try {
      return localStorage.getItem('bluher_dark_mode') === 'true';
    } catch {
      return false;
    }
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('bluher_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [isPublicRoute, setIsPublicRoute] = useState(window.location.hash === '#tienda');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const [clienteParaPedido, setClienteParaPedido] = useState(null);
  const [etiquetasImpresion, setEtiquetasImpresion] = useState(null);
  const [dialogConfig, setDialogConfig] = useState(null);

  const pedidosRef = useRef(pedidos);
  pedidosRef.current = pedidos;

  const userProfileRef = useRef(userProfile);
  userProfileRef.current = userProfile;

  const dialogs = useMemo(() => ({
    alert: (msg, title) => setDialogConfig({ type: 'alert', message: msg, title: title || 'Bluher' }),
    confirm: (msg, onConfirm, title) => setDialogConfig({ type: 'confirm', message: msg, title: title || 'Confirmación', onConfirm }),
    prompt: (msg, onConfirm, title) => setDialogConfig({ type: 'prompt', message: msg, title: title || 'Entrada de Datos', onConfirm })
  }), []);

  useEffect(() => {
    if (darkMode) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    try {
      localStorage.setItem('bluher_dark_mode', String(darkMode));
    } catch { /* ignore */ }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem('bluher_sidebar_collapsed', String(sidebarCollapsed));
    } catch { /* ignore */ }
  }, [sidebarCollapsed]);

  useEffect(() => {
    const handleHashChange = () => setIsPublicRoute(window.location.hash === '#tienda');
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Control de Sesión Anti-Carrera
  useEffect(() => {
    if (!auth) {
      setAuthLoading(false);
      return;
    }
    let timeoutId;

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        clearTimeout(timeoutId);
        setUser(currentUser);
        if (currentUser.isAnonymous) {
          setUserProfile(null);
          setAuthLoading(false);
        }
      } else {
        setUser(null);
        setUserProfile(null);
        setAuthLoading(false);

        timeoutId = setTimeout(async () => {
          if (!auth.currentUser) {
            try {
              await signInAnonymously(auth);
            } catch (error) {
              console.warn('No se pudo crear anónimo:', error.message);
            }
          }
        }, 1500);
      }
    });

    return () => {
      clearTimeout(timeoutId);
      unsubscribe();
    };
  }, []);

  // Perfil de Empleados
  useEffect(() => {
    if (!db || !user || user.isAnonymous) return;

    let isFirstLoad = true;
    const unsubs = [];

    const userRef = doc(db, 'artifacts', appId, 'public', 'data', 'users', user.uid);
    unsubs.push(onSnapshot(userRef, async (snap) => {
      try {
        if (snap.exists()) {
          const profile = snap.data();
          setUserProfile(profile);
          if (isFirstLoad) {
            isFirstLoad = false;
            if (!profile.isOnline) {
              updateDoc(userRef, { isOnline: true }).catch(() => {});
              addDoc(collection(db, 'artifacts', appId, 'public', 'data', 'logs'), {
                accion: 'INICIO_SESION',
                detalle: 'El usuario inició sesión en el sistema.',
                usuarioEmail: profile.email,
                usuarioNombre: profile.nombre,
                usuarioRol: profile.role,
                fecha: Date.now()
              }).catch(() => {});
            }
          }
        } else {
          const newProfile = {
            uid: user.uid,
            email: user.email,
            nombre: user.displayName || 'Usuario',
            foto: user.photoURL || '',
            role: 'Pendiente',
            isApproved: false,
            isOnline: true,
            fechaRegistro: Date.now()
          };
          await setDoc(userRef, newProfile);
          setUserProfile(newProfile);
        }
      } catch (err) {
        console.error('Error cargando perfil de usuario:', err);
      } finally {
        setAuthLoading(false);
        setSigningIn(false);
      }
    }, (err) => {
      console.error('Error escuchando perfil de usuario:', err);
      setAuthLoading(false);
      setSigningIn(false);
    }));

    return () => unsubs.forEach(u => u());
  }, [user]);

  // Carga de Datos Públicos
  useEffect(() => {
    if (!db) return;
    const unsubs = [];
    const onError = (e) => console.warn('Firestore Listener Error Público:', e.message);

    unsubs.push(onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'catalogo'), (docSnap) => {
      setCatalogo(docSnap.exists() && docSnap.data().categorias ? docSnap.data().categorias : DEFAULT_CATALOGO);
    }, onError));

    unsubs.push(onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock'), (docSnap) => {
      setStockInventario(docSnap.exists() ? docSnap.data() : {});
    }, onError));

    unsubs.push(onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'general'), (docSnap) => {
      if (docSnap.exists()) setConfigGral(docSnap.data());
    }, onError));

    unsubs.push(onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'zonas_delivery'), (docSnap) => {
      if (docSnap.exists() && Array.isArray(docSnap.data()?.zonas) && docSnap.data().zonas.length > 0) {
        setZonasDelivery(docSnap.data().zonas);
      } else {
        setZonasDelivery(DEFAULT_ZONAS_DELIVERY);
      }
    }, onError));

    return () => unsubs.forEach(unsub => unsub());
  }, []);

  // Carga de Datos Privados (Solo Empleados Aprobados)
  useEffect(() => {
    if (!db || !userProfile?.isApproved) return;
    const unsubs = [];
    const haceNoventa = Date.now() - (90 * 24 * 60 * 60 * 1000);

    const qRecientes = query(
      collection(db, 'artifacts', appId, 'public', 'data', 'pedidos'),
      where('fechaCreacion', '>=', haceNoventa),
      orderBy('fechaCreacion', 'desc'),
      limit(800)
    );
    unsubs.push(onSnapshot(qRecientes, (snapshot) => {
      const recientes = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      setPedidos(prev => {
        const ids = new Set(recientes.map(p => p.id));
        const anteriores = prev.filter(p => !ids.has(p.id) && (p.fechaCreacion || 0) < haceNoventa);
        return [...recientes, ...anteriores];
      });
    }));

    const qActivosAntiguos = query(
      collection(db, 'artifacts', appId, 'public', 'data', 'pedidos'),
      where('status', 'in', ['Pendiente', 'Rechazado']),
      where('fechaCreacion', '<', haceNoventa),
      limit(50)
    );
    unsubs.push(onSnapshot(qActivosAntiguos, (snapshot) => {
      if (snapshot.empty) return;
      const antiguos = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      setPedidos(prev => {
        const ids = new Set(antiguos.map(p => p.id));
        const resto = prev.filter(p => !ids.has(p.id));
        return [...resto, ...antiguos];
      });
    }));

    unsubs.push(onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'notas'), (docSnap) => {
      setNotasInventario(docSnap.exists() ? docSnap.data() : {});
    }));

    // Listener compartido y acotado de movimientos (reutilizado por Inventario, Despacho y Recepción)
    const qMovimientos = query(
      collection(db, 'artifacts', appId, 'public', 'data', 'movimientos'),
      orderBy('fechaCreacion', 'desc'),
      limit(250)
    );
    unsubs.push(onSnapshot(qMovimientos, (snapshot) => {
      setMovimientos(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
    }));

    const esAdminOAuditor = [ROLES.ADMIN, ROLES.AUDITORIA].includes(userProfile.role);
    if (esAdminOAuditor) {
      unsubs.push(onSnapshot(collection(db, 'artifacts', appId, 'public', 'data', 'users'), (snapshot) => {
        setUsuarios(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
      }));

      const qLogs = query(
        collection(db, 'artifacts', appId, 'public', 'data', 'logs'),
        orderBy('fecha', 'desc'),
        limit(50)
      );
      unsubs.push(onSnapshot(qLogs, (snapshot) => {
        setLogs(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
      }));
    }

    return () => unsubs.forEach(unsub => unsub());
  }, [userProfile?.isApproved, userProfile?.role]);

  // Carga bajo demanda por fecha (DD/MM/YYYY)
  const cargarPedidosPorFecha = useCallback(async (fechaStr) => {
    try {
      const snap = await getDocs(
        query(
          collection(db, 'artifacts', appId, 'public', 'data', 'pedidos'),
          where('fechaDespacho', '==', fechaStr),
          orderBy('fechaCreacion', 'desc'),
          limit(500)
        )
      );
      const nuevos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setPedidos(prev => {
        const ids = new Set(nuevos.map(p => p.id));
        const resto = prev.filter(p => !ids.has(p.id));
        return [...nuevos, ...resto];
      });
      return nuevos;
    } catch (e) {
      console.error('Error cargando pedidos por fecha:', e);
      return [];
    }
  }, []);

  // Carga bajo demanda por rango ISO (YYYY-MM-DD)
  const cargarPedidosPorRango = useCallback(async (fechaInicioISO, fechaFinISO) => {
    try {
      const [yI, mI, dI] = fechaInicioISO.split('-');
      const [yF, mF, dF] = fechaFinISO.split('-');
      const tsInicio = new Date(yI, mI - 1, dI, 0, 0, 0).getTime();
      const tsFin = new Date(yF, mF - 1, dF, 23, 59, 59).getTime();

      const snap = await getDocs(
        query(
          collection(db, 'artifacts', appId, 'public', 'data', 'pedidos'),
          where('fechaCreacion', '>=', tsInicio),
          where('fechaCreacion', '<=', tsFin),
          orderBy('fechaCreacion', 'desc'),
          limit(1000)
        )
      );
      const nuevos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setPedidos(prev => {
        const ids = new Set(nuevos.map(p => p.id));
        const resto = prev.filter(p => !ids.has(p.id));
        return [...nuevos, ...resto];
      });
      return nuevos;
    } catch (e) {
      console.error('Error cargando pedidos por rango:', e);
      return [];
    }
  }, []);

  const registrarLogSistem = useCallback(async (perfilActivo, accion, detalle) => {
    if (!perfilActivo) return;
    try {
      await addDoc(collection(db, 'artifacts', appId, 'public', 'data', 'logs'), {
        accion,
        detalle,
        usuarioEmail: perfilActivo.email,
        usuarioNombre: perfilActivo.nombre,
        usuarioRol: perfilActivo.role,
        fecha: Date.now()
      });
    } catch (e) {
      console.error(e);
    }
  }, []);

  const loggear = useCallback((accion, detalle) => {
    registrarLogSistem(userProfileRef.current, accion, detalle);
  }, [registrarLogSistem]);

  const signInGoogle = async () => {
    if (!auth) {
      dialogs.alert('Faltan las variables de entorno de Firebase (.env) para iniciar sesión en este entorno local.', 'Configuración requerida');
      return;
    }
    try {
      setSigningIn(true);
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      console.error(error);
      const code = error?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        // El usuario cerró el popup voluntariamente
      } else if (code === 'auth/unauthorized-domain') {
        dialogs.alert(
          `El dominio "${window.location.hostname}" no está autorizado en Firebase Authentication.\n\nAgrégalo en Firebase Console → Authentication → Settings → Authorized domains para iniciar sesión desde esta URL.`,
          'Dominio no autorizado'
        );
      } else if (code === 'auth/popup-blocked') {
        dialogs.alert(
          'Tu navegador bloqueó la ventana de Google. Habilita las ventanas emergentes (pop-ups) para este sitio e intenta nuevamente.',
          'Ventana bloqueada'
        );
      } else {
        dialogs.alert(`Error de conexión al iniciar sesión (${code || 'desconocido'}).`, 'Error de acceso');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const cerrarSesion = async () => {
    if (userProfile && user) {
      try {
        await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'users', user.uid), { isOnline: false });
        await registrarLogSistem(userProfile, 'CIERRE_SESION', 'Cerró sesión.');
      } catch { /* ignore */ }
    }
    await signOut(auth);
    window.location.hash = '';
    window.location.reload();
  };

  const cambiarEstadoPedido = useCallback(async (id, nuevoEstado) => {
    try {
      await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', id), { status: nuevoEstado });
      loggear('ESTADO_PEDIDO_ACTUALIZADO', `Se cambió a ${nuevoEstado}.`);
    } catch {
      dialogs.alert('Error de red al intentar cambiar el estado.', 'Fallo de conexión');
    }
  }, [dialogs, loggear]);

  const handleTabClick = useCallback((tab) => {
    setActiveTab(tab);
    setIsMobileMenuOpen(false);
  }, []);

  // CRM: actualizar cliente en lote
  const handleActualizarCliente = useCallback(async (clienteModificado) => {
    try {
      const { keyOriginal, nombre, cedula, telefono, direccion } = clienteModificado;

      const pedidosActualizar = pedidosRef.current.filter(p => {
        const tlf = p.clienteTelefono ? String(p.clienteTelefono).trim() : '';
        const ci = p.clienteCedula ? String(p.clienteCedula).trim() : '';
        const nom = p.clienteNombre ? String(p.clienteNombre).trim() : 'Sin Nombre';
        const key = tlf || ci || nom;
        return key === keyOriginal;
      });

      await Promise.all(
        pedidosActualizar.map(p =>
          updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', p.id), {
            clienteNombre: nombre,
            clienteCedula: cedula,
            clienteTelefono: telefono,
            direccion
          })
        )
      );

      loggear('CLIENTE_ACTUALIZADO', `Se actualizaron los datos de ${nombre} en ${pedidosActualizar.length} pedidos.`);
      dialogs.alert(`Datos de contacto de ${nombre} actualizados correctamente en su historial.`, 'Éxito');
    } catch (error) {
      console.error('Error al actualizar cliente:', error);
      dialogs.alert('Error de red al actualizar los datos del cliente.', 'Error');
    }
  }, [dialogs, loggear]);

  const combinarPedidosHistoricos = useCallback((nuevos = []) => {
    if (!Array.isArray(nuevos) || nuevos.length === 0) return;
    setPedidos((prev) => {
      const ids = new Set(prev.map((p) => p.id));
      const faltantes = nuevos.filter((p) => p && p.id && !ids.has(p.id));
      if (faltantes.length === 0) return prev;
      return [...prev, ...faltantes];
    });
  }, []);

  const handleTomarPedido = useCallback((cliente) => {
    setClienteParaPedido(cliente);
    setActiveTab('ventas');
    setIsMobileMenuOpen(false);
  }, []);

  const cambiarFechaDespacho = useCallback(async (pedidoId, nuevaFechaStr) => {
    try {
      await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedidoId), {
        fechaDespacho: nuevaFechaStr
      });
      setPedidos(prev => prev.map(p => p.id === pedidoId ? { ...p, fechaDespacho: nuevaFechaStr } : p));
      loggear('FECHA_DESPACHO_MODIFICADA', `Fecha de despacho cambiada a ${nuevaFechaStr} (pedido ${pedidoId})`);
      return true;
    } catch (e) {
      console.error('Error cambiando fecha de despacho:', e);
      return false;
    }
  }, [loggear]);

  const renombrarAsesora = useCallback(async (nombreAntiguo, nombreNuevo) => {
    if (!nombreAntiguo || !nombreNuevo || nombreAntiguo === nombreNuevo) return 0;
    try {
      const target = nombreAntiguo.trim().toLowerCase();
      const pedidosAfectados = pedidosRef.current.filter(
        p => p.asesora && p.asesora.trim().toLowerCase() === target
      );
      if (pedidosAfectados.length === 0) return 0;
      await Promise.all(
        pedidosAfectados.map(p =>
          updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', p.id), { asesora: nombreNuevo })
        )
      );
      setPedidos(prev => prev.map(p =>
        p.asesora && p.asesora.trim().toLowerCase() === target
          ? { ...p, asesora: nombreNuevo }
          : p
      ));
      loggear('ASESORA_RENOMBRADA', `Asesora "${nombreAntiguo}" renombrada a "${nombreNuevo}" en ${pedidosAfectados.length} pedidos.`);
      return pedidosAfectados.length;
    } catch (e) {
      console.error('Error renombrando asesora:', e);
      return -1;
    }
  }, [loggear]);

  const handleImprimirEtiquetas = useCallback((pedidosSeleccionados, numeracion = {}) => {
    if (!pedidosSeleccionados || pedidosSeleccionados.length === 0) return;
    setEtiquetasImpresion({
      pedidos: [...pedidosSeleccionados],
      numeracion: { ...numeracion }
    });
  }, []);

  useEffect(() => {
    if (!etiquetasImpresion || etiquetasImpresion.pedidos.length === 0) return;

    let limpiado = false;
    const limpiar = () => {
      if (limpiado) return;
      limpiado = true;
      setEtiquetasImpresion(null);
    };

    window.addEventListener('afterprint', limpiar);

    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        window.print();
      });
    });

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      window.removeEventListener('afterprint', limpiar);
    };
  }, [etiquetasImpresion]);

  // Badges memoizados en una sola pasada O(n)
  const badges = useMemo(() => {
    let ventas = 0;
    let admin = 0;
    let despacho = 0;
    let recepcion = 0;

    for (let i = 0; i < pedidos.length; i++) {
      const p = pedidos[i];
      if (p.status === 'Rechazado' || p.esPublico) ventas++;
      if (p.status === 'Pendiente') admin++;
      if (p.status === 'Validado') {
        if (!p.tipoDespacho || p.tipoDespacho === 'Nacional') despacho++;
        else if (p.tipoDespacho === 'Tienda' || p.tipoDespacho === 'Entrega en tienda' || p.tipoDespacho === 'Delivery') {
          recepcion++;
        }
      }
    }

    let inventario = 0;
    for (let i = 0; i < movimientos.length; i++) {
      if (movimientos[i].status === 'PENDIENTE') inventario++;
    }

    let usuariosPendientes = 0;
    for (let i = 0; i < usuarios.length; i++) {
      if (!usuarios[i].isApproved) usuariosPendientes++;
    }

    return { ventas, admin, despacho, recepcion, inventario, usuariosPendientes };
  }, [pedidos, movimientos, usuarios]);

  // Lista memoizada para impresión (evita recalcular fechas en cada render de App)
  const pedidosImpresionDefault = useMemo(() => {
    if (etiquetasImpresion) return etiquetasImpresion.pedidos;
    const { timeHoy } = getCaracasDateInfo();
    return pedidos.filter(p => {
      if (p.status !== 'Validado' || p.esAbono) return false;
      if (p.tipoDespacho === 'Tienda' || p.tipoDespacho === 'Entrega en tienda' || p.tipoDespacho === 'Delivery') return false;
      if (!p.fechaDespacho || p.fechaDespacho === 'Sin Fecha') return false;
      const parts = p.fechaDespacho.split('/');
      if (parts.length !== 3) return false;
      const timeDespacho = new Date(parts[2], parts[1] - 1, parts[0]).getTime();
      return timeDespacho <= timeHoy;
    });
  }, [pedidos, etiquetasImpresion]);

  const { todayStr: todayStrApp, todayLocaleVE } = useMemo(() => getCaracasDateInfo(), [activeTab, configGral]);
  const tasaNum = parseFloat(configGral?.tasaDia || 0);
  const tasaFormatted = Number.isFinite(tasaNum) && tasaNum > 0
    ? tasaNum.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '—';
  const tasaActualizadaHoy = configGral?.ultimaActualizacion === todayLocaleVE || configGral?.ultimaActualizacion === todayStrApp;

  let content;

  if (isPublicRoute) {
    content = (
      <Suspense fallback={<div className="min-h-screen p-6 bg-[#F8F9FF] dark:bg-[#031427]"><ViewSkeleton label="Cargando tienda..." /></div>}>
        <PublicPortal
          catalogo={catalogo}
          stock={stockInventario}
          config={configGral}
          db={db}
          appId={appId}
          dialogs={dialogs}
          onBack={() => { window.location.hash = ''; }}
          darkMode={darkMode}
          setDarkMode={setDarkMode}
        />
      </Suspense>
    );
  } else if (authLoading || (user && !userProfile && !user.isAnonymous)) {
    content = (
      <div className="min-h-screen flex flex-col items-center justify-center p-4 text-center bg-[#F8F9FF] dark:bg-[#031427] text-[#0B1C30] dark:text-[#D3E4FE] transition-colors">
        <img src={BRAND_LOGO} alt="Logo Bluher" className="h-16 mb-6 logo-bluher animate-pulse" />
        <Loader2 className="animate-spin text-[#006398] dark:text-[#93CCFF] mb-3" size={36} />
        <div className="font-display font-bold text-lg tracking-tight">Verificando seguridad...</div>
        <p className="text-xs text-[#43474F] dark:text-slate-400 mt-1">Conectando con Bluher Sys ERP</p>
      </div>
    );
  } else if (!user || user.isAnonymous) {
    content = (
      <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-[#F8F9FF] dark:bg-[#031427] transition-colors text-[#0B1C30] dark:text-[#D3E4FE] relative">
        <div className="absolute top-4 right-4">
          <button
            type="button"
            onClick={() => setDarkMode(!darkMode)}
            className="p-2.5 bg-white dark:bg-[#102034] border border-[#C3C6D1] dark:border-[#26364A] rounded-xl shadow-card text-[#003366] dark:text-[#93CCFF] hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] transition-colors"
            title={darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          >
            {darkMode ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>

        <div className="bg-white dark:bg-[#102034] p-8 md:p-10 rounded-2xl shadow-xl max-w-sm w-full text-center border border-[#C3C6D1]/80 dark:border-[#26364A] border-t-4 border-t-[#003366] dark:border-t-[#006398]">
          <img src={BRAND_LOGO} alt="Logo Bluher" className="h-20 mx-auto object-contain mb-6 logo-bluher" />
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EFF4FF] dark:bg-[#1B2B3F] text-[#003366] dark:text-[#93CCFF] font-mono text-[11px] font-semibold mb-3">
            BLUHER SYS ERP
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight mb-1.5">Ingreso al Sistema</h1>
          <p className="text-[#43474F] dark:text-slate-400 mb-7 text-sm">
            Gestión comercial, pagos e inventario dual.
          </p>
          <button
            type="button"
            onClick={signInGoogle}
            disabled={signingIn}
            className="w-full bg-[#001E40] hover:bg-[#003366] dark:bg-[#006398] dark:hover:bg-[#0284C7] disabled:opacity-65 text-white font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-2.5 transition-all shadow-sm mb-3 text-sm"
          >
            {signingIn ? <><Loader2 size={17} className="animate-spin" /> Conectando con Google...</> : 'Acceso Empleados (Google)'}
          </button>
          <button
            type="button"
            onClick={() => { window.location.hash = '#tienda'; }}
            className="w-full bg-[#EFF4FF] dark:bg-[#1B2B3F] hover:bg-[#DCE9FF] dark:hover:bg-[#26364A] text-[#003366] dark:text-[#D3E4FE] font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-2.5 transition-all border border-[#C3C6D1]/80 dark:border-[#26364A] text-sm"
          >
            <Store size={17} /> Comprar Online (Clientes)
          </button>
        </div>
      </div>
    );
  } else if (userProfile && !userProfile.isApproved) {
    content = (
      <div className="min-h-screen flex items-center justify-center p-4 text-center bg-[#F8F9FF] dark:bg-[#031427] transition-colors text-[#0B1C30] dark:text-[#D3E4FE]">
        <div className="bg-white dark:bg-[#102034] p-8 md:p-10 rounded-2xl shadow-xl max-w-md w-full border border-[#C3C6D1]/80 dark:border-[#26364A] border-t-4 border-t-[#904D00] dark:border-t-[#FFB77D]">
          <ShieldCheck size={48} className="mx-auto text-[#904D00] dark:text-[#FFB77D] mb-4" />
          <h2 className="font-display text-2xl font-bold">Cuenta en Revisión</h2>
          <p className="text-[#43474F] dark:text-slate-400 mt-2 mb-7 text-sm leading-relaxed">
            Tu correo <b className="text-[#0B1C30] dark:text-white">{user.email}</b> espera aprobación de un administrador.
          </p>
          <button
            type="button"
            onClick={cerrarSesion}
            className="px-4 py-2 rounded-lg text-sm font-semibold text-[#006398] dark:text-[#93CCFF] hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] transition-colors"
          >
            Cerrar sesión
          </button>
        </div>
      </div>
    );
  } else {
    const r = userProfile?.role;
    const showVentas = [ROLES.ADMIN, ROLES.VENTAS, ROLES.ADMINISTRACION, ROLES.DESPACHO].includes(r);
    const showAdmin = [ROLES.ADMIN, ROLES.ADMINISTRACION, ROLES.AUDITORIA].includes(r);
    const showDespacho = [ROLES.ADMIN, ROLES.ADMINISTRACION, ROLES.DESPACHO, ROLES.AUDITORIA].includes(r);
    const showRecepcion = [ROLES.ADMIN, ROLES.ADMINISTRACION, ROLES.DESPACHO].includes(r);
    const showClientes = [ROLES.ADMIN, ROLES.ADMINISTRACION, ROLES.VENTAS, ROLES.AUDITORIA].includes(r);
    const showConsignaciones = [ROLES.ADMIN, ROLES.ADMINISTRACION, ROLES.VENTAS, ROLES.AUDITORIA].includes(r);
    const showReportes = [ROLES.ADMIN, ROLES.ADMINISTRACION, ROLES.AUDITORIA, ROLES.DESPACHO, ROLES.VENTAS].includes(r);
    const showInventario = [ROLES.ADMIN, ROLES.ADMINISTRACION, ROLES.VENTAS, ROLES.AUDITORIA, ROLES.DESPACHO].includes(r);
    const showUsuarios = [ROLES.ADMIN].includes(r);
    const showLogs = [ROLES.ADMIN, ROLES.AUDITORIA].includes(r);

    const activeTitle = activeTab === 'admin' && r === ROLES.AUDITORIA
      ? 'Auditoría de Pagos'
      : (TAB_TITLES[activeTab] || 'Bluher Sys');

    content = (
      <div className="flex flex-col min-h-screen bg-[#F8F9FF] dark:bg-[#031427] text-[#0B1C30] dark:text-[#D3E4FE] transition-colors selection:bg-sky-200 dark:selection:bg-sky-900 print:bg-white print:min-h-0">
        <div className="flex flex-1 relative print:block">
          {/* Cortina móvil */}
          {isMobileMenuOpen && (
            <div
              className="fixed inset-0 bg-[#031427]/60 z-40 md:hidden print:hidden transition-opacity"
              onClick={() => setIsMobileMenuOpen(false)}
            />
          )}

          {/* SIDEBAR LATERAL — Dirección A (Precisión Operativa) */}
          <aside
            id="recepcion"
            className={`print:hidden fixed inset-y-0 left-0 z-50 bg-[#003366] dark:bg-[#0B1C30] text-slate-200 border-r border-sky-900/60 dark:border-[#1B2B3F] flex flex-col h-full transform transition-all duration-200 ease-out md:sticky md:top-0 md:h-screen md:translate-x-0 ${
              sidebarCollapsed ? 'w-[248px] md:w-[72px]' : 'w-[248px]'
            } ${isMobileMenuOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}`}
          >
            {/* Cabecera de Marca */}
            <div className={`h-14 flex items-center ${sidebarCollapsed ? 'md:justify-center md:px-2 px-4 justify-between' : 'justify-between px-4'} border-b border-white/10 shrink-0`}>
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#006398] flex items-center justify-center font-display font-extrabold text-white text-sm shadow-sm shrink-0">
                  B
                </div>
                {!sidebarCollapsed && (
                  <div className="min-w-0 leading-tight">
                    <div className="font-display font-bold text-white text-sm tracking-wide truncate">BLUHER</div>
                    <div className="font-mono text-[10px] text-sky-300/80 uppercase tracking-wider">SYS ERP</div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(false)}
                className="md:hidden p-1.5 rounded-lg bg-white/10 text-white hover:bg-white/20 transition-colors"
                aria-label="Cerrar menú"
              >
                <X size={18} />
              </button>

              <button
                type="button"
                onClick={() => setSidebarCollapsed((c) => !c)}
                className="hidden md:flex p-1.5 rounded-lg text-sky-200/80 hover:text-white hover:bg-white/10 transition-colors"
                title={sidebarCollapsed ? 'Expandir barra lateral' : 'Colapsar barra lateral'}
                aria-label={sidebarCollapsed ? 'Expandir barra lateral' : 'Colapsar barra lateral'}
              >
                {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
              </button>
            </div>

            {/* Navegación agrupada */}
            <nav className={`mt-3 flex flex-col gap-1 ${sidebarCollapsed ? 'md:px-2 px-3' : 'px-3'} overflow-y-auto flex-1 pb-4`}>
              {!sidebarCollapsed && (
                <div className="text-[10px] font-semibold text-sky-300/70 dark:text-slate-500 uppercase tracking-widest mt-1 mb-1 px-2">
                  Área Operativa
                </div>
              )}
              {showVentas && (
                <TabButton
                  collapsed={sidebarCollapsed}
                  active={activeTab === 'ventas'}
                  onClick={() => handleTabClick('ventas')}
                  icon={<ShoppingCart size={17} />}
                  label="Ventas y Web"
                  badge={badges.ventas}
                  badgeColor="bg-[#BF0715]"
                />
              )}
              {showConsignaciones && (
                <TabButton
                  collapsed={sidebarCollapsed}
                  active={activeTab === 'consignaciones'}
                  onClick={() => handleTabClick('consignaciones')}
                  icon={<Briefcase size={17} />}
                  label="Consignaciones"
                />
              )}
              {showAdmin && (
                <TabButton
                  collapsed={sidebarCollapsed}
                  active={activeTab === 'admin'}
                  onClick={() => handleTabClick('admin')}
                  icon={<CheckSquare size={17} />}
                  label={r === ROLES.AUDITORIA ? 'Auditoría Pagos' : 'Admin y Pagos'}
                  badge={badges.admin}
                  badgeColor="bg-[#904D00]"
                />
              )}
              {showDespacho && (
                <TabButton
                  collapsed={sidebarCollapsed}
                  active={activeTab === 'despacho'}
                  onClick={() => handleTabClick('despacho')}
                  icon={<Truck size={17} />}
                  label="Despacho Nacional"
                  badge={badges.despacho}
                />
              )}
              {showRecepcion && (
                <TabButton
                  collapsed={sidebarCollapsed}
                  active={activeTab === 'recepcion'}
                  onClick={() => handleTabClick('recepcion')}
                  icon={<Inbox size={17} />}
                  label="Recepción Tienda"
                  badge={badges.recepcion}
                />
              )}

              {(showReportes || showClientes || showInventario || showUsuarios || showLogs) && (
                <div className="my-2.5 border-t border-white/10 mx-1" />
              )}
              {(showReportes || showClientes || showInventario || showUsuarios || showLogs) && !sidebarCollapsed && (
                <div className="text-[10px] font-semibold text-sky-300/70 dark:text-slate-500 uppercase tracking-widest mb-1 px-2">
                  Gestión y Reportes
                </div>
              )}

              {showClientes && (
                <TabButton
                  collapsed={sidebarCollapsed}
                  active={activeTab === 'clientes'}
                  onClick={() => handleTabClick('clientes')}
                  icon={<UserSquare size={17} />}
                  label="CRM Clientes"
                />
              )}
              {showReportes && (
                <TabButton
                  collapsed={sidebarCollapsed}
                  active={activeTab === 'reportes'}
                  onClick={() => handleTabClick('reportes')}
                  icon={<FileSpreadsheet size={17} />}
                  label="Reportes Financieros"
                />
              )}
              {showInventario && (
                <TabButton
                  collapsed={sidebarCollapsed}
                  active={activeTab === 'inventario'}
                  onClick={() => handleTabClick('inventario')}
                  icon={<Archive size={17} />}
                  label="Inventario Dual"
                  badge={badges.inventario}
                  badgeColor="bg-[#904D00]"
                />
              )}
              {showUsuarios && (
                <TabButton
                  collapsed={sidebarCollapsed}
                  active={activeTab === 'usuarios'}
                  onClick={() => handleTabClick('usuarios')}
                  icon={<Users size={17} />}
                  label="Usuarios"
                  badge={badges.usuariosPendientes}
                  badgeColor="bg-[#BF0715]"
                />
              )}
              {showLogs && (
                <TabButton
                  collapsed={sidebarCollapsed}
                  active={activeTab === 'logs'}
                  onClick={() => handleTabClick('logs')}
                  icon={<FileText size={17} />}
                  label="Auditoría"
                />
              )}
            </nav>

            {/* Footer Sidebar */}
            <div className="p-3 border-t border-white/10 shrink-0">
              <button
                type="button"
                onClick={cerrarSesion}
                title={sidebarCollapsed ? 'Cerrar Sesión' : undefined}
                className={`flex items-center ${sidebarCollapsed ? 'justify-center px-2' : 'justify-center gap-2 px-3'} w-full py-2.5 rounded-lg text-sky-200/80 hover:text-white hover:bg-white/10 transition-colors font-medium text-xs`}
              >
                <LogOut size={16} />
                {!sidebarCollapsed && <span>Cerrar Sesión</span>}
              </button>
            </div>
          </aside>

          {/* COLUMNA PRINCIPAL */}
          <div className="flex-1 flex flex-col min-w-0 print:block">
            {/* BARRA SUPERIOR UTILITARIA (56px, sticky) */}
            <header className="print:hidden sticky top-0 z-30 h-14 bg-white/95 dark:bg-[#0B1C30]/95 border-b border-[#C3C6D1]/70 dark:border-[#1B2B3F] px-3 md:px-6 flex items-center justify-between gap-3 backdrop-blur-sm">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(true)}
                  className="md:hidden p-2 rounded-lg text-[#003366] dark:text-[#D3E4FE] hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] transition-colors"
                  aria-label="Abrir menú"
                >
                  <Menu size={20} />
                </button>
                <h1 className="font-display font-bold text-base md:text-lg text-[#0B1C30] dark:text-white truncate">
                  {activeTitle}
                </h1>
                <span className="hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#EFF4FF] dark:bg-[#1B2B3F] text-[#003366] dark:text-[#93CCFF] font-mono tabular-nums text-[11px] font-semibold">
                  {todayStrApp}
                </span>
              </div>

              <div className="flex items-center gap-2 md:gap-2.5 shrink-0">
                {/* Indicador de Tasa BCV en vivo */}
                <div
                  title={tasaActualizadaHoy ? 'Tasa BCV actualizada hoy' : 'Tasa pendiente por actualizar hoy'}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-mono tabular-nums text-xs font-semibold ${
                    tasaActualizadaHoy
                      ? 'bg-[#EFF4FF] dark:bg-[#102034] border-[#C3C6D1]/80 dark:border-[#26364A] text-[#003366] dark:text-[#D3E4FE]'
                      : 'bg-[#FFDCC3]/70 dark:bg-[#6E3900]/60 border-[#F0B482] dark:border-[#904D00] text-[#2F1500] dark:text-[#FFDCC3]'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${tasaActualizadaHoy ? 'bg-[#006C4A] dark:bg-[#68DBA9]' : 'bg-[#904D00] dark:bg-[#FFB77D] animate-pulse'}`} />
                  <span className="hidden sm:inline text-[11px] font-sans font-medium opacity-80">Tasa:</span>
                  <span>Bs. {tasaFormatted}</span>
                </div>

                {/* Toggle Claro / Oscuro */}
                <button
                  type="button"
                  onClick={() => setDarkMode(!darkMode)}
                  className="p-2 rounded-lg border border-[#C3C6D1]/80 dark:border-[#26364A] bg-white dark:bg-[#102034] text-[#003366] dark:text-[#93CCFF] hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] transition-colors"
                  title={darkMode ? 'Modo claro' : 'Modo oscuro'}
                  aria-label={darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
                >
                  {darkMode ? <Sun size={16} /> : <Moon size={16} />}
                </button>

                {/* Perfil Usuario Activo */}
                <div
                  className="hidden sm:flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full bg-[#EFF4FF] dark:bg-[#102034] border border-[#C3C6D1]/70 dark:border-[#26364A]"
                  title={`${user.displayName || userProfile?.nombre} (${user.email})`}
                >
                  <div className="w-7 h-7 rounded-full bg-[#001E40] dark:bg-[#006398] text-white font-display font-bold text-[11px] flex items-center justify-center shrink-0">
                    {getInitials(userProfile?.nombre || user.displayName)}
                  </div>
                  <div className="leading-tight max-w-[140px]">
                    <div className="text-xs font-semibold text-[#0B1C30] dark:text-white truncate">
                      {userProfile?.nombre || user.displayName}
                    </div>
                    <div className="text-[10px] font-medium text-[#43474F] dark:text-slate-400 truncate">
                      {userProfile?.role}
                    </div>
                  </div>
                </div>
              </div>
            </header>

            {/* VISTAS PRINCIPALES */}
            <main className="flex-1 p-3 sm:p-4 md:p-6 overflow-y-auto print:p-0 print:m-0 print:bg-white print:block print:overflow-visible w-full">
              <div className="max-w-[1400px] mx-auto print:max-w-none print:mx-0">
                <div className="print:hidden">
                  <Suspense fallback={<ViewSkeleton />}>
                    {activeTab === 'ventas' && showVentas && (
                      <PanelVentas
                        perfil={userProfile}
                        pedidos={pedidos}
                        catalogo={catalogo}
                        stock={stockInventario}
                        config={configGral}
                        zonasDelivery={zonasDelivery}
                        db={db}
                        appId={appId}
                        loggear={loggear}
                        dialogs={dialogs}
                        cambiarEstadoPedido={cambiarEstadoPedido}
                        clientePreCargado={clienteParaPedido}
                        setClientePreCargado={setClienteParaPedido}
                        onPedidosHistoricosEncontrados={combinarPedidosHistoricos}
                      />
                    )}

                    {activeTab === 'consignaciones' && showConsignaciones && (
                      <PanelConsignaciones
                        perfil={userProfile}
                        catalogo={catalogo}
                        stock={stockInventario}
                        config={configGral}
                        db={db}
                        appId={appId}
                        loggear={loggear}
                        dialogs={dialogs}
                      />
                    )}

                    {activeTab === 'admin' && showAdmin && (
                      <PanelAdmin
                        perfil={userProfile}
                        config={configGral}
                        pedidos={pedidos}
                        stock={stockInventario}
                        loggear={loggear}
                        db={db}
                        appId={appId}
                        dialogs={dialogs}
                        onCambiarFechaDespacho={cambiarFechaDespacho}
                        onRenombrarAsesora={renombrarAsesora}
                        onCargarPorRango={cargarPedidosPorRango}
                      />
                    )}

                    {activeTab === 'despacho' && showDespacho && (
                      <PanelDespacho
                        pedidos={pedidos}
                        catalogo={catalogo}
                        stock={stockInventario}
                        movimientosCompartidos={movimientos}
                        cambiarEstado={cambiarEstadoPedido}
                        db={db}
                        appId={appId}
                        loggear={loggear}
                        dialogs={dialogs}
                        perfil={userProfile}
                        onCambiarFechaDespacho={cambiarFechaDespacho}
                        onCargarPorFecha={cargarPedidosPorFecha}
                        onImprimirEtiquetas={handleImprimirEtiquetas}
                      />
                    )}

                    {activeTab === 'recepcion' && showRecepcion && (
                      <PanelRecepcion
                        pedidos={pedidos}
                        catalogo={catalogo}
                        stock={stockInventario}
                        movimientosCompartidos={movimientos}
                        perfil={userProfile}
                        db={db}
                        appId={appId}
                        loggear={loggear}
                        dialogs={dialogs}
                      />
                    )}

                    {activeTab === 'clientes' && showClientes && (
                      <PanelClientes
                        pedidos={pedidos}
                        perfil={userProfile}
                        db={db}
                        appId={appId}
                        onActualizarCliente={handleActualizarCliente}
                        onTomarPedido={handleTomarPedido}
                        onPedidosHistoricosEncontrados={combinarPedidosHistoricos}
                      />
                    )}

                    {activeTab === 'reportes' && showReportes && (
                      <PanelReportes
                        perfil={userProfile}
                        pedidos={pedidos}
                        catalogo={catalogo}
                        stock={stockInventario}
                        onCargarPorRango={cargarPedidosPorRango}
                      />
                    )}

                    {activeTab === 'inventario' && showInventario && (
                      <PanelInventario
                        stock={stockInventario}
                        notas={notasInventario}
                        catalogo={catalogo}
                        movimientos={movimientos}
                        pedidos={pedidos}
                        db={db}
                        appId={appId}
                        loggear={loggear}
                        perfil={userProfile}
                        dialogs={dialogs}
                      />
                    )}

                    {activeTab === 'usuarios' && showUsuarios && (
                      <PanelUsuarios
                        usuarios={usuarios}
                        db={db}
                        appId={appId}
                        loggear={loggear}
                        dialogs={dialogs}
                      />
                    )}

                    {activeTab === 'logs' && showLogs && <PanelLogs logs={logs} />}
                  </Suspense>
                </div>

                {/* VISTA DE IMPRESIÓN DE ETIQUETAS (Preservada intacta) */}
                <VistaImpresion
                  pedidos={pedidosImpresionDefault}
                  numeracion={etiquetasImpresion ? etiquetasImpresion.numeracion : {}}
                  mantenerOrden={Boolean(etiquetasImpresion)}
                />
              </div>
            </main>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={darkMode ? 'dark' : ''}>
      {content}
      <GlobalDialog config={dialogConfig} setConfig={setDialogConfig} />
    </div>
  );
}
