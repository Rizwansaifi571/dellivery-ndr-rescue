import Link from 'next/link';
import styles from './Brand.module.css';
import { Icon } from './Icon';

/** Our mark. It always leads to the start of the area that the visitor is in. */
export const Brand = ({ href = '/', name = 'NDR Rescue' }: { href?: string; name?: string }) => (
  <Link href={href} className={styles.brand}><span className={styles.mark}><Icon name="parcel" size={20} /></span>{name}</Link>
);
