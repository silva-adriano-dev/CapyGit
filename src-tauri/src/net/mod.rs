pub mod bitwarden;
pub mod credentials;
pub mod environments;
pub mod grafana;
pub mod grafana_match;
pub mod http;
pub mod jenkins;
pub mod jenkins_parse;

/// Junta os campos de `extra` no objeto `target`.
pub fn merge(target: &mut serde_json::Value, extra: serde_json::Value) {
    if let (Some(target), serde_json::Value::Object(extra)) = (target.as_object_mut(), extra) {
        target.extend(extra);
    }
}
