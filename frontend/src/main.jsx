import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';

// Catatan: react-leaflet v4.2.1 memanggil map.remove() pada cleanup StrictMode
// tanpa menginisialisasi ulang MapContainer, sehingga render tanpa StrictMode
// memastikan instance peta Leaflet tetap hidup saat development.
createRoot(document.getElementById('root')).render(<App />);
