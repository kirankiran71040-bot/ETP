import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { PlantProvider } from './context/PlantContext';
import { AutomationProvider } from './context/AutomationContext';
import { AutomationOverlay } from './components/AutomationOverlay';
import { AppLayout } from './layouts/AppLayout';
import { CommandCentrePage } from './pages/CommandCentrePage';
import { ConfigurationPage } from './pages/ConfigurationPage';
import { GenerationPage } from './pages/GenerationPage';
import { CharacterisationPage } from './pages/CharacterisationPage';
import { HandlingPage } from './pages/HandlingPage';
import { VolumeReductionPage } from './pages/VolumeReductionPage';
import { InventoryPage } from './pages/InventoryPage';
import { CompliancePage } from './pages/CompliancePage';
import { DisposalPage } from './pages/DisposalPage';
import { TechnologyPage } from './pages/TechnologyPage';
import { ReportsPage } from './pages/ReportsPage';
import { ReferencesPage } from './pages/ReferencesPage';
import { SettingsPage } from './pages/SettingsPage';
import { ChemicalConsumptionPage } from './pages/ChemicalConsumptionPage';
import { StorageForecastPage } from './pages/StorageForecastPage';
import { RecommendationsPage } from './pages/RecommendationsPage';

export default function App() {
  return (
    <BrowserRouter>
      <PlantProvider>
        <AutomationProvider>
          <AppLayout>
            <Routes>
              <Route path="/" element={<CommandCentrePage />} />
              <Route path="/configuration" element={<ConfigurationPage />} />
              <Route path="/generation" element={<GenerationPage />} />
              <Route path="/chemicals" element={<ChemicalConsumptionPage />} />
              <Route path="/characterisation" element={<CharacterisationPage />} />
              <Route path="/handling" element={<HandlingPage />} />
              <Route path="/volume-reduction" element={<VolumeReductionPage />} />
              <Route path="/inventory" element={<InventoryPage />} />
              <Route path="/storage-forecast" element={<StorageForecastPage />} />
              <Route path="/compliance" element={<CompliancePage />} />
              <Route path="/disposal" element={<DisposalPage />} />
              <Route path="/technology" element={<TechnologyPage />} />
              <Route path="/recommendations" element={<RecommendationsPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/references" element={<ReferencesPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AppLayout>
          <AutomationOverlay />
        </AutomationProvider>
      </PlantProvider>
    </BrowserRouter>
  );
}
