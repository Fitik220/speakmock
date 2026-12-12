import { useNavigate } from 'react-router-dom';
import { Header, HistoryLink } from '../components/Header';
import { Button } from '../components/Button';
import { useTitle } from '../engine/useTitle';
import s from './Page.module.css';

export default function NotFound() {
  useTitle('Page not found');
  const navigate = useNavigate();
  return (
    <div className="page">
      <Header>
        <div className={s.actions}>
          <HistoryLink />
        </div>
      </Header>
      <main className={s.main}>
        <div className={s.titleBlock}>
          <span className="eyebrow">Error 404</span>
          <h1 className={s.h1}>Page not found</h1>
        </div>
        <p className={s.lead}>This page doesn’t exist. The link may be old or mistyped.</p>
        <div className={s.actions}>
          <Button onClick={() => navigate('/')}>Go to the start</Button>
          <Button variant="secondary" onClick={() => navigate('/history')}>
            Your history
          </Button>
        </div>
      </main>
    </div>
  );
}
