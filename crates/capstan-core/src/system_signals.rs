//! Wake and network-change signals where no native notification is wired in.
//! Windows registers for its system messages in the glue layer instead.
//!
//! Each signal lets [`crate::VaultManager::probe_connections`] restart a retry
//! cycle that ran out while the machine slept or was offline.
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, UdpSocket};
use std::time::{Duration, Instant, SystemTime};
use tokio_util::sync::CancellationToken;

pub const POLL_INTERVAL: Duration = Duration::from_secs(5);
/// Wall-clock time passing this far beyond the monotonic clock, which stops
/// while the machine sleeps, means it slept. Clock corrections smaller than
/// this are ignored; larger ones cost one extra probe.
const SLEEP_GAP: Duration = Duration::from_secs(15);

/// The local address each family would send from to reach the internet.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Routes {
    v4: Option<IpAddr>,
    v6: Option<IpAddr>,
}

impl Routes {
    #[must_use]
    pub fn current() -> Self {
        // Documentation addresses (RFC 5737, RFC 3849), routed like the internet.
        Self {
            v4: source(SocketAddr::from((Ipv4Addr::new(192, 0, 2, 1), 9))),
            v6: source(SocketAddr::from((
                Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1),
                9,
            ))),
        }
    }
}

/// Connecting a UDP socket sends nothing; it only asks the routing table.
fn source(target: SocketAddr) -> Option<IpAddr> {
    let any: SocketAddr = if target.is_ipv4() {
        (Ipv4Addr::UNSPECIFIED, 0).into()
    } else {
        (Ipv6Addr::UNSPECIFIED, 0).into()
    };
    let socket = UdpSocket::bind(any).ok()?;
    socket.connect(target).ok()?;
    socket.local_addr().ok().map(|address| address.ip())
}

/// What the previous look saw.
#[derive(Debug, Clone, Copy)]
pub struct Watch {
    wall: SystemTime,
    monotonic: Instant,
    routes: Routes,
}

impl Watch {
    #[must_use]
    pub fn new(wall: SystemTime, monotonic: Instant, routes: Routes) -> Self {
        Self {
            wall,
            monotonic,
            routes,
        }
    }

    /// Whether the machine woke or its routes changed since the last look.
    pub fn changed(&mut self, wall: SystemTime, monotonic: Instant, routes: Routes) -> bool {
        let awake = monotonic.saturating_duration_since(self.monotonic);
        let woke = wall
            .duration_since(self.wall)
            .is_ok_and(|passed| passed > awake + SLEEP_GAP);
        let moved = routes != self.routes;
        *self = Self::new(wall, monotonic, routes);
        woke || moved
    }
}

/// Calls `signal` after each wake or route change until `stop` is cancelled.
pub async fn watch(stop: CancellationToken, mut signal: impl FnMut() + Send) {
    let mut watch = Watch::new(SystemTime::now(), Instant::now(), Routes::current());
    loop {
        tokio::select! {
            biased;
            () = stop.cancelled() => break,
            () = tokio::time::sleep(POLL_INTERVAL) => {}
        }
        if watch.changed(SystemTime::now(), Instant::now(), Routes::current()) {
            signal();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn route(last: u8) -> Routes {
        Routes {
            v4: Some(IpAddr::V4(Ipv4Addr::new(10, 0, 0, last))),
            v6: None,
        }
    }

    #[test]
    fn a_wall_clock_jump_beyond_the_monotonic_clock_is_a_wake() {
        let (wall, monotonic) = (SystemTime::UNIX_EPOCH, Instant::now());
        let mut watch = Watch::new(wall, monotonic, route(1));
        let step = POLL_INTERVAL;
        // An ordinary poll, and a small clock correction.
        assert!(!watch.changed(wall + step, monotonic + step, route(1)));
        assert!(!watch.changed(
            wall + step * 2 + Duration::from_secs(10),
            monotonic + step * 2,
            route(1)
        ));
        // An hour asleep: the monotonic clock moved one poll.
        assert!(watch.changed(
            wall + step * 3 + Duration::from_secs(3600),
            monotonic + step * 3,
            route(1)
        ));
        // A clock set backwards is not a wake.
        assert!(!watch.changed(wall, monotonic + step * 4, route(1)));
    }

    #[test]
    fn a_new_source_address_or_a_lost_route_is_a_network_change() {
        let (wall, monotonic) = (SystemTime::UNIX_EPOCH, Instant::now());
        let mut watch = Watch::new(wall, monotonic, route(1));
        assert!(watch.changed(wall, monotonic, route(2)));
        assert!(!watch.changed(wall, monotonic, route(2)));
        assert!(watch.changed(wall, monotonic, Routes::default()));
        assert!(watch.changed(wall, monotonic, route(2)));
    }

    #[test]
    fn the_source_address_comes_from_the_routing_table() {
        let loopback = SocketAddr::from((Ipv4Addr::LOCALHOST, 9));
        assert_eq!(source(loopback), Some(IpAddr::V4(Ipv4Addr::LOCALHOST)));
        // Reading the table never fails outright, online or not.
        let _ = Routes::current();
    }

    #[tokio::test(start_paused = true)]
    async fn watching_stops_when_asked() {
        let stop = CancellationToken::new();
        let task = tokio::spawn(watch(stop.clone(), || {}));
        tokio::time::advance(POLL_INTERVAL * 3).await;
        stop.cancel();
        task.await.unwrap();
    }
}
