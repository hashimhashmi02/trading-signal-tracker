import { SignalForm } from './components/SignalForm';
import { SignalDashboard } from './components/SignalDashboard';

export default function App() {
  return (
    <div className="app">
      <header className="app-header">
        <h1>Trading Signal Tracker</h1>
        <p className="subtitle">
          Live status owned by a 5s worker · dashboard auto-refreshes every 15s
        </p>
      </header>
      <main className="layout">
        <SignalForm />
        <SignalDashboard />
      </main>
    </div>
  );
}
