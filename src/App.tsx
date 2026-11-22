import { Navigate, Route, Routes } from 'react-router-dom';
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
import IssuesPage from './pages/IssuesPage';
import SettingsPage from './pages/SettingsPage';
import SalesEntryPage from './pages/SalesEntryPage';
import StockPage from './pages/StockPage';

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="menuler/:menuId" element={<MenuPage />} />
        <Route path="urunler" element={<ProductsPage />} />
        <Route path="urunler/:id" element={<ProductDetail />} />
        <Route path="ara-receteler" element={<SubRecipesPage />} />
        <Route path="ara-receteler/:id" element={<SubRecipeDetail />} />
        <Route path="hammaddeler" element={<IngredientsPage />} />
        <Route path="toppingler" element={<ToppingsPage />} />
        <Route path="tedarikciler" element={<SuppliersPage />} />
        <Route path="simulasyon" element={<SimulationPage />} />
        <Route path="menu-muhendisligi" element={<EngineeringPage />} />
        <Route path="veri-kontrol" element={<IssuesPage />} />
        <Route path="ayarlar" element={<SettingsPage />} />
        <Route path="satis-girisi" element={<SalesEntryPage />} />
        <Route path="stok" element={<StockPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
