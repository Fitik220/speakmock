import { Link } from 'react-router-dom';
import { Header, HistoryLink } from '../components/Header';
import { SettingsButton } from '../components/SettingsButton';
import { useTitle } from '../engine/useTitle';
import s from './Page.module.css';

export default function Privacy() {
  useTitle('Privacy');
  return (
    <div className="page">
      <Header>
        <div className={s.actions}>
          <HistoryLink />
          <SettingsButton />
        </div>
      </Header>
      <main className={s.main}>
        <div className={s.titleBlock}>
          <span className="eyebrow">Privacy</span>
          <h1 className={s.h1}>Your data</h1>
        </div>
        <p className={s.lead}>
          SpeakMock has no accounts. This browser gets a random ID the first time you open the site,
          and your tests are linked to that ID only. We don’t ask for your name or email.
        </p>

        <section className={s.card} aria-labelledby="p-what">
          <h2 className={s.h2} id="p-what">
            What we store
          </h2>
          <ul>
            <li>
              <strong>Recordings</strong> of your answers.
            </li>
            <li>
              <strong>Transcripts</strong>: the text of what you said.
            </li>
            <li>
              <strong>Scores and feedback</strong>: bands, comments and the mistakes we found.
            </li>
            <li>
              Test details: date, mode, topics, how long it took. Your IP address, for the daily
              test limit.
            </li>
          </ul>
          <p>
            Your settings, the unfinished test and copies of your last recordings are also kept in
            this browser.
          </p>
        </section>

        <section className={s.card} aria-labelledby="p-who">
          <h2 className={s.h2} id="p-who">
            Who processes it
          </h2>
          <p>
            To turn your speech into text, your recordings are sent through OpenRouter to an
            external speech recognition service. The transcripts are then sent the same way to an AI
            model, which rates them and writes the feedback. We don’t sell your data or use it for
            advertising.
          </p>
        </section>

        <section className={s.card} aria-labelledby="p-long">
          <h2 className={s.h2} id="p-long">
            How long we keep it
          </h2>
          <p>
            Recordings are deleted automatically after <strong>30 days</strong>. Transcripts and
            scores stay, so that your history and progress chart keep working, until you delete
            them.
          </p>
        </section>

        <section className={s.card} aria-labelledby="p-delete">
          <h2 className={s.h2} id="p-delete">
            How to delete it
          </h2>
          <ul>
            <li>
              One test: open it from{' '}
              <Link to="/history" className={s.link}>
                History
              </Link>
              , then “⋯” → <em>Delete this attempt</em>.
            </li>
            <li>
              Everything: at the bottom of{' '}
              <Link to="/history" className={s.link}>
                History
              </Link>
              , choose <em>Delete all my data</em>. This removes your tests, recordings, transcripts
              and scores from our server and from this browser.
            </li>
          </ul>
          <p>
            Clearing your browser data removes the ID, but not the tests on our server: delete them
            first.
          </p>
        </section>
      </main>
    </div>
  );
}
