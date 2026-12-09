//! TLS 1.3 between Macs, with no certificate authorities: the client accepts only the
//! host certificate whose fingerprint it was given, and the host accepts any client
//! certificate but lets in only fingerprints it has paired (host.rs). Both sides still
//! check the handshake signatures, so the other side must hold the private key.

use std::sync::Arc;

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{verify_tls12_signature, verify_tls13_signature, CryptoProvider, WebPkiSupportedAlgorithms};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use rustls::server::danger::{ClientCertVerified, ClientCertVerifier};
use rustls::{CertificateError, ClientConfig, DigitallySignedStruct, DistinguishedName, ServerConfig, SignatureScheme};

use super::identity::{fingerprint, Identity};

fn provider() -> Arc<CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// The name sent in the handshake. Nothing checks it: the fingerprint is what counts.
pub fn server_name() -> ServerName<'static> {
    ServerName::try_from("multisurf.local").expect("a valid name")
}

pub fn server_config(id: &Identity) -> Result<Arc<ServerConfig>, String> {
    let provider = provider();
    let algs = provider.signature_verification_algorithms;
    let config = ServerConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .with_client_cert_verifier(Arc::new(AnyClient { algs }))
        .with_single_cert(vec![id.cert.clone()], PrivateKeyDer::Pkcs8(id.key.clone_key()))
        .map_err(|e| e.to_string())?;
    Ok(Arc::new(config))
}

pub fn client_config(id: &Identity, pinned: &str) -> Result<Arc<ClientConfig>, String> {
    let provider = provider();
    let algs = provider.signature_verification_algorithms;
    let config = ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(Pinned { fingerprint: pinned.to_string(), algs }))
        .with_client_auth_cert(vec![id.cert.clone()], PrivateKeyDer::Pkcs8(id.key.clone_key()))
        .map_err(|e| e.to_string())?;
    Ok(Arc::new(config))
}

/// Whether a handshake failed because the other side wasn't the Mac we expected.
pub fn is_wrong_host(err: &std::io::Error) -> bool {
    err.get_ref()
        .and_then(|e| e.downcast_ref::<rustls::Error>())
        .is_some_and(|e| matches!(e, rustls::Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure)))
}

#[derive(Debug)]
struct Pinned {
    fingerprint: String,
    algs: WebPkiSupportedAlgorithms,
}

impl ServerCertVerifier for Pinned {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        if fingerprint(end_entity) == self.fingerprint {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure))
        }
    }

    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls12_signature(message, cert, dss, &self.algs)
    }

    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(message, cert, dss, &self.algs)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.algs.supported_schemes()
    }
}

#[derive(Debug)]
struct AnyClient {
    algs: WebPkiSupportedAlgorithms,
}

impl ClientCertVerifier for AnyClient {
    fn root_hint_subjects(&self) -> &[DistinguishedName] {
        &[]
    }

    fn verify_client_cert(&self, _end_entity: &CertificateDer<'_>, _intermediates: &[CertificateDer<'_>], _now: UnixTime) -> Result<ClientCertVerified, rustls::Error> {
        // Which certificates may come in is decided after the handshake, by fingerprint.
        Ok(ClientCertVerified::assertion())
    }

    fn client_auth_mandatory(&self) -> bool {
        true
    }

    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls12_signature(message, cert, dss, &self.algs)
    }

    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(message, cert, dss, &self.algs)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.algs.supported_schemes()
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::remote::identity::{fingerprint, Identity};
    use rustls::pki_types::PrivatePkcs8KeyDer;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    pub(crate) fn make() -> Identity {
        let made = rcgen::generate_simple_self_signed(vec!["multisurf".to_string()]).unwrap();
        let cert = made.cert.der().to_vec();
        Identity { fingerprint: fingerprint(&cert), cert: CertificateDer::from(cert), key: PrivatePkcs8KeyDer::from(made.signing_key.serialize_der()) }
    }

    /// Handshakes a client that pins `pinned` with a host using `host`. Returns the
    /// client fingerprint the host saw, or the client's error.
    async fn handshake(host: &Identity, client: &Identity, pinned: &str) -> Result<String, std::io::Error> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let acceptor = tokio_rustls::TlsAcceptor::from(server_config(host).unwrap());
        let server = tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.unwrap();
            let mut s = acceptor.accept(tcp).await.ok()?;
            let seen = s.get_ref().1.peer_certificates().and_then(|c| c.first()).map(|c| fingerprint(c));
            let mut buf = [0u8; 5];
            s.read_exact(&mut buf).await.ok()?;
            s.write_all(&buf).await.ok()?;
            seen
        });
        let connector = tokio_rustls::TlsConnector::from(client_config(client, pinned).unwrap());
        let tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
        let mut s = connector.connect(server_name(), tcp).await?;
        s.write_all(b"hello").await?;
        let mut buf = [0u8; 5];
        s.read_exact(&mut buf).await?;
        assert_eq!(&buf, b"hello");
        Ok(server.await.unwrap().expect("the host saw a certificate"))
    }

    #[tokio::test]
    async fn pinned_hosts_connect_and_see_the_client() {
        let (host, client) = (make(), make());
        let seen = handshake(&host, &client, &host.fingerprint).await.unwrap();
        assert_eq!(seen, client.fingerprint);
    }

    #[tokio::test]
    async fn another_host_is_refused() {
        let (host, impostor, client) = (make(), make(), make());
        let err = handshake(&impostor, &client, &host.fingerprint).await.unwrap_err();
        assert!(is_wrong_host(&err), "{err}");
    }
}
