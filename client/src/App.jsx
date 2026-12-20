import React, { useEffect, useState } from 'react';
import { Route, Routes } from 'react-router-dom';
import { api } from './api.js';
import TopNav from './components/TopNav.jsx';
import Dashboard from './pages/Dashboard.jsx';
import RepoLayout from './pages/RepoLayout.jsx';
import CodeView from './pages/CodeView.jsx';
import IssuesView from './pages/IssuesView.jsx';
import PullsView from './pages/PullsView.jsx';
import PullDetail from './pages/PullDetail.jsx';
import CommitsView from './pages/CommitsView.jsx';
import ActivityView from './pages/ActivityView.jsx';
import GuideView from './pages/GuideView.jsx';
import SettingsView from './pages/SettingsView.jsx';

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('lf-theme') || 'light');
  const [agentSettings, setAgentSettings] = useState({ provider: 'builtin', model: 'local-mentor-v1' });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('lf-theme', theme);
  }, [theme]);

  useEffect(() => {
    api('/api/settings')
      .then(setAgentSettings)
      .catch(() => {});
  }, []);

  const toggleTheme = () => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));

  return (
    <div className="app-shell">
      <TopNav theme={theme} onToggleTheme={toggleTheme} agentSettings={agentSettings} />
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/guide" element={<GuideView />} />
        <Route path="/settings" element={<SettingsView onSaved={setAgentSettings} />} />
        <Route path="/:owner/:name" element={<RepoLayout />}>
          <Route index element={<CodeView />} />
          <Route path="tree/*" element={<CodeView />} />
          <Route path="blob/*" element={<CodeView />} />
          <Route path="issues" element={<IssuesView />} />
          <Route path="issues/:number" element={<IssuesView />} />
          <Route path="pulls" element={<PullsView />} />
          <Route path="pulls/:number" element={<PullDetail />} />
          <Route path="commits" element={<CommitsView />} />
          <Route path="activity" element={<ActivityView />} />
        </Route>
      </Routes>
    </div>
  );
}
