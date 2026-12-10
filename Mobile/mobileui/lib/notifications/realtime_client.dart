// ignore_for_file: file_names
import 'dart:async';
import 'dart:convert';

import 'package:web_socket_channel/web_socket_channel.dart';

import '../apiconfig.dart';

/// One shared WebSocket to the API's /ws/notifications channel.
///
/// The signed-in resident joins as `role=citizen` and receives:
///   • ticket.updated   when an admin changes status, progress, or notes
///   • message.created  when the admin replies in a conversation
///
/// A dropped connection is retried every few seconds. The polling timers in
/// AppWebNotif and InquiryPage stay in place as a fallback, so the app still
/// works if a proxy blocks WebSockets.
class RealtimeClient {
  RealtimeClient({String? baseUrl}) : _baseUrl = baseUrl ?? ApiConfig.baseUrl;

  final String _baseUrl;
  final StreamController<Map<String, dynamic>> _events =
      StreamController<Map<String, dynamic>>.broadcast();

  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _subscription;
  Timer? _retry;
  String? _email;
  bool _disposed = false;

  Stream<Map<String, dynamic>> get events => _events.stream;

  bool get isConnected => _channel != null;

  void connect(String email) {
    final who = email.trim().toLowerCase();
    if (who.isEmpty) {
      disconnect();
      return;
    }
    if (who == _email && _channel != null) return;

    _close();
    _email = who;
    _open();
  }

  void _open() {
    final who = _email;
    if (who == null || _disposed) return;

    final wsBase = _baseUrl.replaceFirst(RegExp(r'^http'), 'ws');
    final uri = Uri.parse(
      '$wsBase/ws/notifications'
      '?role=citizen&email=${Uri.encodeQueryComponent(who)}',
    );

    try {
      final channel = WebSocketChannel.connect(uri);
      _channel = channel;
      _subscription = channel.stream.listen(
        _onData,
        onError: (_) => _drop(),
        onDone: _drop,
        cancelOnError: true,
      );
    } on Exception {
      _drop();
    }
  }

  void _onData(dynamic raw) {
    if (raw is! String) return;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map) {
        _events.add(Map<String, dynamic>.from(decoded));
      }
    } on FormatException {
      // Not a JSON frame; ignore it.
    }
  }

  void _drop() {
    _subscription?.cancel();
    _subscription = null;
    _channel = null;

    if (_disposed || _email == null) return;
    _retry ??= Timer(const Duration(seconds: 3), () {
      _retry = null;
      if (_email != null) _open();
    });
  }

  void _close() {
    _retry?.cancel();
    _retry = null;
    _subscription?.cancel();
    _subscription = null;
    _channel?.sink.close();
    _channel = null;
  }

  void disconnect() {
    _email = null;
    _close();
  }

  void dispose() {
    _disposed = true;
    _email = null;
    _close();
    _events.close();
  }
}

/// One connection for the whole app: the tab shell opens it after sign-in and
/// screens listen to [RealtimeClient.events].
final RealtimeClient realtimeClient = RealtimeClient();
