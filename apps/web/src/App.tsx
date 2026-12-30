import { lazy,Suspense } from "react";
import { PageLoading,PageBoundary } from "./components/PageState";
import { BrowserRouter, Navigate, Route, Routes,useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "./lib/auth";
import { AppShell } from "./components/layout/AppShell";
const LoginPage = lazy(() => import("./features/auth/LoginPage").then(m => ({ default: m.LoginPage })));
const DashboardPage = lazy(() => import("./features/dashboard/DashboardPage").then(m => ({ default: m.DashboardPage })));
const DressDetailPage = lazy(() => import("./features/dresses/DressDetailPage").then(m => ({ default: m.DressDetailPage })));
const ProductsStockPage = lazy(() => import("./features/products-stock/ProductsStockPage").then(m => ({ default: m.ProductsStockPage })));
const BillingPage = lazy(() => import("./features/billing/BillingPage").then(m => ({ default: m.BillingPage })));
const RentalsPage = lazy(() => import("./features/rentals/RentalsPage").then(m => ({ default: m.RentalsPage })));
const CustomOrdersPage = lazy(() => import("./features/custom-orders/CustomOrdersPage").then(m => ({ default: m.CustomOrdersPage })));
const CustomersPage = lazy(() => import("./features/customers/CustomersPage").then(m => ({ default: m.CustomersPage })));
const PurchasesPage = lazy(() => import("./features/purchases/PurchasesPage").then(m => ({ default: m.PurchasesPage })));
const ExpensesPage = lazy(() => import("./features/expenses/ExpensesPage").then(m => ({ default: m.ExpensesPage })));
const ReportsPage = lazy(() => import("./features/reports/ReportsPage").then(m => ({ default: m.ReportsPage })));
const NotificationsPage = lazy(() => import("./features/notifications/NotificationsPage").then(m => ({ default: m.NotificationsPage })));
const SettingsPage = lazy(() => import("./features/settings/SettingsPage").then(m => ({ default: m.SettingsPage })));

const FinancePage = lazy(() => import("./features/finance/FinancePage").then(m => ({default:m.FinancePage})));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000, retry: 1 },
  },
});

function ProtectedRoutes() {
  const location=useLocation();
  const { staff, loading } = useAuth();
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-stone-500">Loading Boutique OS...</div>;
  }
  if (!staff) {
    return <Navigate to="/login" replace state={{from:location.pathname}} />;
  }

  return (
    <AppShell>
      <PageBoundary key={location.pathname}><Suspense fallback={<PageLoading/>}><Routes>
        <Route
          path="/"
          element={staff.role === "tailor" ? <Navigate to="/custom-orders" replace /> : <DashboardPage />}
        />
        <Route path="/dresses/:pieceId" element={<DressDetailPage />} />
        <Route path="/products" element={<ProductsStockPage />} />
        <Route path="/billing" element={<BillingPage />} />
        <Route path="/rentals" element={<RentalsPage />} />
        <Route path="/custom-orders" element={<CustomOrdersPage />} />
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/purchases" element={<PurchasesPage />} />
        <Route path="/expenses" element={<ExpensesPage />} />
        <Route path="/finance" element={<FinancePage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes></Suspense></PageBoundary>
    </AppShell>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Suspense fallback={<PageLoading/>}><LoginPage /></Suspense>} />
            <Route path="/*" element={<ProtectedRoutes />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
