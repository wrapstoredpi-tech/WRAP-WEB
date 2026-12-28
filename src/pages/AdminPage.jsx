import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useProductsContext } from '../context/ProductsContext';
import { AdminLogin } from '../components/admin/AdminLogin';
import { AdminHeader } from '../components/admin/AdminHeader';
import { AdminOverviewTab } from '../components/admin/AdminOverviewTab';
import { AdminOrdersTab } from '../components/admin/AdminOrdersTab';
import { AdminHeroTab } from '../components/admin/AdminHeroTab';
import { AdminFeaturedTab } from '../components/admin/AdminFeaturedTab';
import { AdminMostWantedTab } from '../components/admin/AdminMostWantedTab';
import { AdminLaunchSaleTab } from '../components/admin/AdminLaunchSaleTab';
import { AdminOffersTab } from '../components/admin/AdminOffersTab';
import { AdminProductOffersTab } from '../components/admin/AdminProductOffersTab';
import { AdminProductsTab } from '../components/admin/AdminProductsTab';
import { supabase, supabaseConfigured } from '../lib/supabase';
import {
  fetchAdminOrders,
  transitionAdminOrderStatus,
  saveAdminOrderTracking,
  cancelAdminOrder,
  initiateAdminRazorpayRefund,
} from '../lib/checkout';

function isGenuineOrder(ord) {
  if (!ord || !ord.orderId) return false;
  const name = (ord.contact?.name || '').trim().toLowerCase();
  if (name.includes('__') || name.includes('hero_slide') || name.includes('system')) return false;
  return true;
}

// Order updates come back without the signed links to custom case photos: keep the ones we have
function keepPhotoLinks(oldOrder, newOrder) {
  const links = new Map(
    (oldOrder?.items || []).filter((it) => it.custom_image_url).map((it) => [it.custom_image_path, it.custom_image_url])
  );
  if (links.size === 0) return newOrder;
  return {
    ...newOrder,
    items: (newOrder.items || []).map((it) =>
      it.custom_image_path && !it.custom_image_url && links.has(it.custom_image_path)
        ? { ...it, custom_image_url: links.get(it.custom_image_path) }
        : it
    ),
  };
}

export function AdminPage() {
  const { products, refetch } = useProductsContext();

  // Enforce noindex robots meta for administrative portal
  useEffect(() => {
    let metaRobots = document.querySelector('meta[name="robots"]');
    let created = false;
    if (!metaRobots) {
      metaRobots = document.createElement('meta');
      metaRobots.setAttribute('name', 'robots');
      document.head.appendChild(metaRobots);
      created = true;
    }
    const prevContent = metaRobots.getAttribute('content');
    metaRobots.setAttribute('content', 'noindex');

    return () => {
      if (created) {
        metaRobots.remove();
      } else if (prevContent) {
        metaRobots.setAttribute('content', prevContent);
      } else {
        metaRobots.removeAttribute('content');
      }
    };
  }, []);

  // Authentication State
  const [adminUser, setAdminUser] = useState(() => {
    try {
      const local = localStorage.getItem('wrapstore_admin_auth');
      if (local) return JSON.parse(local);
      const session = sessionStorage.getItem('wrapstore_admin_auth');
      if (session) return JSON.parse(session);
    } catch (e) {
      console.warn('Error reading admin session:', e);
    }
    return null;
  });

  // Auto-restore admin session from Supabase if active session exists and user has authorized profile
  useEffect(() => {
    if (adminUser || !supabaseConfigured || !supabase) return;

    let isMounted = true;
    supabase.auth
      .getSession()
      .then(async ({ data: { session }, error }) => {
        if (error || !session?.user || !isMounted) return;

        try {
          const { data: profile } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', session.user.id)
            .maybeSingle();

          const allowedRoles = ['super_admin', 'store_manager', 'admin'];
          if (
            profile &&
            profile.is_active !== false &&
            allowedRoles.includes((profile.role || '').toLowerCase())
          ) {
            const authData = {
              id: profile.id,
              email: profile.email || session.user.email,
              fullName: profile.full_name || 'Admin',
              role: profile.role || 'store_manager',
              avatarUrl: profile.avatar_url || null,
              authenticatedAt: new Date().toISOString(),
            };
            localStorage.setItem('wrapstore_admin_auth', JSON.stringify(authData));
            if (isMounted) {
              setAdminUser(authData);
            }
          }
        } catch (err) {
          console.warn('[AdminPage] Auto-restore session check error:', err);
        }
      })
      .catch((err) => {
        console.warn('[AdminPage] getSession unexpected error:', err);
      });

    return () => {
      isMounted = false;
    };
  }, [adminUser]);

  // Background profile sync: If an admin is logged in with a profile ID, ensure account is still active
  useEffect(() => {
    if (!adminUser?.id || !supabaseConfigured || !supabase) return;

    let isMounted = true;
    supabase
      .from('profiles')
      .select('*')
      .eq('id', adminUser.id)
      .maybeSingle()
      .then(({ data: profile, error }) => {
        if (!isMounted || error || !profile) return;

        // If deactivated in Supabase profiles, immediately revoke access
        if (profile.is_active === false) {
          console.warn('[AdminPage] Admin profile deactivated. Revoking session.');
          localStorage.removeItem('wrapstore_admin_auth');
          sessionStorage.removeItem('wrapstore_admin_auth');
          supabase.auth.signOut().catch(() => {});
          setAdminUser(null);
          return;
        }

        // Sync name or role if updated in profiles
        if (
          profile.role !== adminUser.role ||
          profile.full_name !== adminUser.fullName ||
          profile.email !== adminUser.email
        ) {
          const updated = {
            ...adminUser,
            role: profile.role || adminUser.role,
            fullName: profile.full_name || adminUser.fullName,
            email: profile.email || adminUser.email,
          };
          setAdminUser(updated);
          try {
            if (localStorage.getItem('wrapstore_admin_auth')) {
              localStorage.setItem('wrapstore_admin_auth', JSON.stringify(updated));
            } else if (sessionStorage.getItem('wrapstore_admin_auth')) {
              sessionStorage.setItem('wrapstore_admin_auth', JSON.stringify(updated));
            }
          } catch {}
        }
      })
      .catch((err) => {
        console.warn('[AdminPage] Profile sync check error:', err);
      });

    return () => {
      isMounted = false;
    };
  }, [adminUser?.id]);

  // Active View Tab
  const [activeTab, setActiveTab] = useState('overview');

  // Orders State — backed exclusively by Supabase via /api/admin/orders
  const [orders, setOrders] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState('');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const realtimeChannelRef = useRef(null);

  const applyServerOrderUpdate = useCallback((serverOrder) => {
    if (!serverOrder?.id) return;
    const same = (o) => o && (o.id === serverOrder.id || o.orderId === serverOrder.orderId);
    setOrders((prev) => {
      const idx = prev.findIndex(same);
      if (idx < 0) return [serverOrder, ...prev];
      const next = [...prev];
      next[idx] = keepPhotoLinks(prev[idx], serverOrder);
      return next;
    });
    setSelectedOrder((curr) => (same(curr) ? keepPhotoLinks(curr, serverOrder) : curr));
  }, []);

  // Fetch online orders strictly from Supabase via server-side admin endpoint
  const fetchSupabaseOrders = useCallback(async () => {
    if (!adminUser || !supabaseConfigured || !supabase) return;
    setOrdersLoading(true);
    setOrdersError('');
    try {
      const remoteOrders = await fetchAdminOrders();
      const filtered = (remoteOrders || []).filter(isGenuineOrder);
      setOrders(filtered);
      setSelectedOrder((curr) => {
        if (!curr) return null;
        return filtered.find((o) => o.id === curr.id || o.orderId === curr.orderId) || curr;
      });
    } catch (err) {
      console.warn('[AdminPage] fetchSupabaseOrders error:', err);
      setOrdersError(err.message || 'Unable to load orders from Supabase.');
    } finally {
      setOrdersLoading(false);
    }
  }, [adminUser]);

  useEffect(() => {
    fetchSupabaseOrders();
  }, [fetchSupabaseOrders]);

  // Realtime Supabase Subscription:
  // When a product is sold through POS or an online order/payment/history changes, refresh live!
  useEffect(() => {
    if (!adminUser || !supabaseConfigured || !supabase) return;

    try {
      const channelTopic = `admin-realtime-${Math.random().toString(36).substring(2, 9)}`;
      const channel = supabase.channel(channelTopic);

      channel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => {
          refetch();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'product_images' }, () => {
          refetch();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'invoices' }, () => {
          refetch();
          fetchSupabaseOrders();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'invoice_items' }, () => {
          refetch();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'online_orders' }, () => {
          refetch();
          fetchSupabaseOrders();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'online_order_status_history' }, () => {
          fetchSupabaseOrders();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, () => {
          fetchSupabaseOrders();
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            console.log('[Admin Realtime] Connected to POS sales and order sync stream');
          }
        });

      realtimeChannelRef.current = channel;
    } catch (err) {
      console.warn('[Admin Realtime] Subscription error:', err);
    }

    return () => {
      if (realtimeChannelRef.current) {
        try {
          supabase.removeChannel(realtimeChannelRef.current);
        } catch {}
        realtimeChannelRef.current = null;
      }
    };
  }, [adminUser, refetch, fetchSupabaseOrders]);

  // Persist fulfillment transition directly in Supabase via /api/admin/orders
  const handleUpdateOrderStatus = useCallback(
    async (orderId, targetStatus, metadata = {}) => {
      const res = await transitionAdminOrderStatus({
        orderId,
        targetStatus,
        trackingNumber: metadata.trackingNumber ?? null,
        courierName: metadata.courierName ?? null,
        trackingUrl: metadata.trackingUrl ?? null,
        note: metadata.note ?? null,
      });
      if (res?.order) {
        applyServerOrderUpdate(res.order);
      } else {
        await fetchSupabaseOrders();
      }
      return res;
    },
    [applyServerOrderUpdate, fetchSupabaseOrders]
  );

  // Persist courier / tracking updates directly in Supabase
  const handleUpdateOrderTracking = useCallback(
    async (orderId, trackingData) => {
      const res = await saveAdminOrderTracking({
        orderId,
        trackingNumber: trackingData.trackingNumber ?? null,
        courierName: trackingData.courierName ?? null,
        trackingUrl: trackingData.trackingUrl ?? null,
      });
      if (res?.order) {
        applyServerOrderUpdate(res.order);
      } else {
        await fetchSupabaseOrders();
      }
      return res;
    },
    [applyServerOrderUpdate, fetchSupabaseOrders]
  );

  // Atomically cancel order & restore deducted inventory via Supabase RPC
  const handleCancelOrder = useCallback(
    async (orderId, { reason = '', initiateRefund = false } = {}) => {
      const res = await cancelAdminOrder({ orderId, reason, initiateRefund });
      if (res?.order) {
        applyServerOrderUpdate(res.order);
      } else {
        await fetchSupabaseOrders();
      }
      refetch();
      return res;
    },
    [applyServerOrderUpdate, fetchSupabaseOrders, refetch]
  );

  // Initiate real Razorpay refund via server-side endpoint
  const handleInitiateRefund = useCallback(
    async (orderId, { reason = '' } = {}) => {
      const res = await initiateAdminRazorpayRefund({ orderId, reason });
      if (res?.order) {
        applyServerOrderUpdate(res.order);
      } else {
        await fetchSupabaseOrders();
      }
      return res;
    },
    [applyServerOrderUpdate, fetchSupabaseOrders]
  );

  // Login handler
  const handleLoginSuccess = (authData) => {
    setAdminUser(authData);
  };

  // Logout handler
  const handleLogout = useCallback(async () => {
    localStorage.removeItem('wrapstore_admin_auth');
    sessionStorage.removeItem('wrapstore_admin_auth');
    if (supabaseConfigured && supabase) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.warn('[AdminPage] Sign out error:', err);
      }
    }
    setAdminUser(null);
  }, []);

  // Update document title for professional admin experience
  useEffect(() => {
    if (adminUser) {
      document.title = 'WrapStore Admin Portal | Store Operations & Content';
    } else {
      document.title = 'Admin Sign In | WrapStore Operations';
    }
  }, [adminUser]);

  // If unauthenticated, show secure login card
  if (!adminUser) {
    return <AdminLogin onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <div
      className={`flex flex-col font-sans ${
        activeTab === 'orders' ? 'h-dvh min-h-[640px] bg-[#f4f5f7]' : 'min-h-screen bg-[#FAFAF9]'
      }`}
    >
      {/* Admin Navigation & User Top Bar */}
      <AdminHeader
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onLogout={handleLogout}
        adminEmail={adminUser.email}
        adminUser={adminUser}
        fullWidth={activeTab === 'orders'}
        onRefresh={activeTab === 'orders' ? fetchSupabaseOrders : undefined}
        refreshing={ordersLoading}
        onOpenNewOrders={(opened) => {
          // One new order opens straight away; several show the list, newest first
          setSelectedOrder((opened.length === 1 && orders.find((o) => o.id === opened[0].id)) || null);
          setActiveTab('orders');
        }}
      />

      {/* Main Workspace Area */}
      <main
        className={`flex-1 w-full mx-auto ${
          activeTab === 'orders' ? 'min-h-0 px-3 sm:px-5 py-3.5' : 'max-w-[1400px] px-4 sm:px-6 py-6 sm:py-8'
        }`}
      >
        {activeTab === 'overview' && (
          <AdminOverviewTab
            orders={orders}
            products={products}
            onNavigateTab={setActiveTab}
            onSelectOrder={(ord) => {
              setSelectedOrder(ord);
              setActiveTab('orders');
            }}
          />
        )}

        {activeTab === 'orders' && (
          <AdminOrdersTab
            orders={orders}
            loading={ordersLoading}
            error={ordersError}
            products={products}
            onUpdateOrderStatus={handleUpdateOrderStatus}
            onUpdateOrderTracking={handleUpdateOrderTracking}
            onCancelOrder={handleCancelOrder}
            onInitiateRefund={handleInitiateRefund}
            selectedOrder={selectedOrder}
            onSelectOrder={setSelectedOrder}
          />
        )}

        {activeTab === 'hero' && <AdminHeroTab />}

        {activeTab === 'featured' && (
          <AdminFeaturedTab
            products={products}
            onRefreshProducts={refetch}
          />
        )}

        {activeTab === 'wanted' && <AdminMostWantedTab products={products} />}

        {activeTab === 'launch' && <AdminLaunchSaleTab products={products} />}

        {activeTab === 'offers' && (
          <div className="space-y-10">
            <AdminProductOffersTab products={products} />
            <div className="border-t border-[#E5E5E3] pt-8">
              <AdminOffersTab products={products} />
            </div>
          </div>
        )}

        {activeTab === 'products' && (
          <AdminProductsTab products={products} />
        )}
      </main>
    </div>
  );
}

export default AdminPage;
