import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { ReadOnly, ReadOnlyBanner } from './components/ui';
import { useAuth, useCan, useCanEditMenu } from './lib/auth';
import { effectiveRole, roleLabel, type Perm } from './lib/perms';
import { useBranch } from './lib/branch';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import MenuPage from './pages/MenuPage';
import ProductsPage from './pages/ProductsPage';
import ProductDetail from './pages/ProductDetail';
import SubRecipesPage from './pages/SubRecipesPage';
import SubRecipeDetail from './pages/SubRecipeDetail';
import IngredientsPage from './pages/IngredientsPage';
import ToppingsPage from './pages/ToppingsPage';
import SuppliersPage from './pages/SuppliersPage';
import SimulationPage from './pages/SimulationPage';
import EngineeringPage from './pages/EngineeringPage';
import VariancePage from './pages/VariancePage';
import PurchaseOrdersPage from './pages/PurchaseOrdersPage';
import InvoicesPage from './pages/InvoicesPage';
import IssuesPage from './pages/IssuesPage';
import SettingsPage from './pages/SettingsPage';
import SalesEntryPage from './pages/SalesEntryPage';
import PosImportPage from './pages/PosImportPage';
import StockPage from './pages/StockPage';
import UsersPage from './pages/UsersPage';
import AuditPage from './pages/AuditPage';
import AllergensPage from './pages/AllergensPage';
import RecipeCardPage from './pages/RecipeCardPage';
import PrepPage from './pages/PrepPage';
import QrMenuPage from './pages/QrMenuPage';
import BranchComparePage from './pages/BranchComparePage';
import BudgetPage from './pages/BudgetPage';
import MobilePage from './pages/MobilePage';
import AssistantPage from './pages/AssistantPage';

const PERM_TEXT: Partial<Record<Perm, string>> = {
  menus: 'menü ve topping fiyatlarını', recipes: 'reçeteleri', ingredients: 'hammaddeleri', suppliers: 'tedarikçi kayıtlarını', stock: 'stok kayıtlarını',
};

/** Sayfanın düzenleme yetkisi yoksa salt okunur açar ve üstte açıklama gösterir */
function Guard({ perm, children }: { perm: Perm; children: ReactNode }) {
  const allowed = useCan(perm);
  const user = useAuth((s) => s.user);
  useBranch((b) => b.current);
  const role = effectiveRole(user);
  return (
    <ReadOnly when={!allowed}>
      {!allowed && <ReadOnlyBanner>Salt okunur: rolünüz ({roleLabel(role)}) {PERM_TEXT[perm] ?? 'bu sayfayı'} değiştirmeye yetkili değil.</ReadOnlyBanner>}
      {children}
    </ReadOnly>
  );
}

/** Menü sayfası: düzenleme yetkisi menünün ait olduğu şubedeki role göre */
function MenuGuard({ children }: { children: ReactNode }) {
  const { menuId = '' } = useParams();
  const allowed = useCanEditMenu(menuId);
  return (
    <ReadOnly when={!allowed}>
      {!allowed && <ReadOnlyBanner>Salt okunur: bu menünün şubesinde menü ve topping fiyatlarını değiştirme yetkiniz yok.</ReadOnlyBanner>}
      {children}
    </ReadOnly>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="menuler/:menuId" element={<MenuGuard><MenuPage /></MenuGuard>} />
        <Route path="urunler" element={<Guard perm="recipes"><ProductsPage /></Guard>} />
        <Route path="urunler/:id" element={<Guard perm="recipes"><ProductDetail /></Guard>} />
        <Route path="ara-receteler" element={<Guard perm="recipes"><SubRecipesPage /></Guard>} />
        <Route path="ara-receteler/:id" element={<Guard perm="recipes"><SubRecipeDetail /></Guard>} />
        <Route path="hammaddeler" element={<Guard perm="ingredients"><IngredientsPage /></Guard>} />
        <Route path="alerjenler" element={<Guard perm="ingredients"><AllergensPage /></Guard>} />
        <Route path="toppingler" element={<Guard perm="menus"><ToppingsPage /></Guard>} />
        <Route path="tedarikciler" element={<Guard perm="suppliers"><SuppliersPage /></Guard>} />
        <Route path="simulasyon" element={<SimulationPage />} />
        <Route path="menu-muhendisligi" element={<EngineeringPage />} />
        <Route path="varyans" element={<VariancePage />} />
        <Route path="siparis" element={<PurchaseOrdersPage />} />
        <Route path="faturalar" element={<InvoicesPage />} />
        <Route path="veri-kontrol" element={<IssuesPage />} />
        <Route path="ayarlar" element={<SettingsPage />} />
        <Route path="satis-girisi" element={<SalesEntryPage />} />
        <Route path="pos-aktarim" element={<PosImportPage />} />
        <Route path="stok" element={<Guard perm="stock"><StockPage /></Guard>} />
        <Route path="hazirlik" element={<PrepPage />} />
        <Route path="qr-menu" element={<Guard perm="settings"><QrMenuPage /></Guard>} />
        <Route path="subeler" element={<BranchComparePage />} />
        <Route path="butce" element={<BudgetPage />} />
        <Route path="mobil" element={<Guard perm="stock"><MobilePage /></Guard>} />
        <Route path="asistan" element={<AssistantPage />} />
        <Route path="kullanicilar" element={<UsersPage />} />
        <Route path="degisiklik-gecmisi" element={<AuditPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
      <Route path="kart/:kind/:id" element={<RecipeCardPage />} />
    </Routes>
  );
}
