import { useEffect, useRef, useState } from 'react';
import { CalendarCheck, ChevronLeft, ClipboardList, Plus, UserCircle } from 'lucide-react';
import { loginUrl, logoutUrl } from '../../../src/session.js';

/* 登录者头像：有真实图片显示图片，加载失败/无图回退首字母 */
function Avatar({ me }) {
  const [failed, setFailed] = useState(false);
  const url = me?.picture || '';
  const initial = ((me?.name || me?.email || 'U').slice(0, 1).toUpperCase());
  return url && !failed
    ? <img className="ah-avatar ah-avatar-img" src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    : <span className="ah-avatar">{initial}</span>;
}

/**
 * 统一吸顶导航：向下滚动自动收起，向上滚动 / 回到顶部自动显示。
 * - me：useMe() 的登录态（undefined 探测中 / null 未登录 / object 已登录）
 * - onBack：提供则显示返回箭头，否则显示品牌标识
 * - action：右侧主操作胶囊 { label, onClick | href }（如「我的会议」「创建」）
 */
export default function AppHeader({ me, onBack, action }) {
  const [hidden, setHidden] = useState(false);
  const lastY = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY || window.pageYOffset || 0;
      const dy = y - lastY.current;
      if (y < 48) setHidden(false);
      else if (dy > 6) setHidden(true);
      else if (dy < -6) setHidden(false);
      lastY.current = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const auth = me === undefined
    ? <span className="ah-auth ah-loading" aria-label="检测登录中"><i /><i /><i /></span>
    : me
      ? <span className="ah-auth" title={me.sub || me.email}>
          <Avatar me={me} />
          <span className="ah-name">{me.name || '已登录'}</span>
          <a className="ah-logout" href={logoutUrl(location.href)}>退出</a>
        </span>
      : <a className="ah-auth ah-login" href={loginUrl(location.href)}><UserCircle /> 登录</a>;

  return (
    <header className={'app-header' + (hidden ? ' collapsed' : '')}>
      <div className="ah-inner">
        <div className="ah-left">
          {onBack
            ? <button type="button" className="ah-icon-btn" onClick={onBack} aria-label="返回"><ChevronLeft /></button>
            : <span className="ah-brand"><span className="ah-brand-ico"><CalendarCheck /></span>会议签到</span>}
        </div>
        <div className="ah-right">
          {action && (action.href
            ? <a className="ah-pill" href={action.href} onClick={action.onClick}>{action.icon === 'plus' ? <Plus /> : <ClipboardList size={16} aria-hidden="true" />}<span>{action.label}</span></a>
            : <button type="button" className="ah-pill" onClick={action.onClick}>{action.icon === 'plus' ? <Plus /> : <ClipboardList size={16} aria-hidden="true" />}<span>{action.label}</span></button>)}
          {auth}
        </div>
      </div>
    </header>
  );
}
