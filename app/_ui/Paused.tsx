import { Icon } from './Icon';

export const Paused = ({ resume }: { resume: () => void }) => (
  <button type="button" className="button" onClick={resume}>
    <Icon name="clock" /> Paused, click to resume
  </button>
);
