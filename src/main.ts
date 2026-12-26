import './styles.css';
import { AppController } from './ui/app';

const app = new AppController();

// Clean up listeners/rAF on Vite HMR disposal
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    app.destroy();
  });
}
