import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Chat } from './Chat.tsx';
import { Ops } from './Ops.tsx';
import '@fontsource-variable/figtree/wght.css';
import './styles.css';

const token = location.pathname.match(/^\/c\/([\w-]+)$/)?.[1];
createRoot(document.getElementById('root')!).render(<StrictMode>{token ? <Chat token={token} /> : <Ops />}</StrictMode>);
