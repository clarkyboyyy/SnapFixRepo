import 'dart:async';

import 'ticketservice.dart';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'data/local_account_store.dart';
import 'models/issuecategory.dart';
import 'notifications/AppWebNotif.dart';
import 'notifications/realtime_client.dart';
import 'screen/auth_screen.dart';
import 'screen/edit_profile.dart';
import 'screen/home.dart';
import 'screen/onboarding_screen.dart';
import 'screen/profile.dart';
import 'screen/report.dart';
import 'screen/report_details.dart';
import 'screen/submit_report.dart';
import 'screen/submitted_report.dart';
import 'screen/update.dart' hide ReportUpdate;
import 'screen/welcome_screen.dart';
import 'theme/app_theme.dart';
import 'screen/signup.dart';
import 'utils/app_layout.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  LocalAccountStore.defaultPrefs = await SharedPreferences.getInstance();

  await Supabase.initialize(
    url: 'https://oymklmxvcftvrinjqryx.supabase.co',
    publishableKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im95bWtsbXh2Y2Z0dnJpbmpxcnl4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwNjQ2NTMsImV4cCI6MjEwODY0MDY1M30.-5CEbJ1k8bRiWzEQCfGb8ANzTfwF3SccbbQZNau3kBc',
  );
  // 2. Forcefully clear the saved account from the device's memory
  await LocalAccountStore().signOut();

  // 3. Start the app with no initial account, forcing it to the Welcome screen
  runApp(const SnapFixApp(initialAccount: null));
}

final supabase = Supabase.instance.client;

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      home: SignupPage(
        onSignedIn: (String email, String? name) {
          // You can add logic here later for what happens after they sign up
          debugPrint('Signed up with: $email');
        },
      ),
    );
  }
}

class SnapFixApp extends StatelessWidget {
  const SnapFixApp({super.key, this.initialAccount});

  /// The account still signed in from an earlier launch, if any.
  final LocalAccount? initialAccount;

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'SnapFix',
    debugShowCheckedModeBanner: false,
    theme: AppTheme.light,
    builder: _appFrame,
    home: AppEntry(initialAccount: initialAccount),
  );

  /// Keeps the layout fluid on phones and bounds how far it stretches on
  /// roomier windows. The height always comes from the device, never 873.
  static Widget _appFrame(BuildContext context, Widget? child) {
    final media = MediaQuery.of(context);
    final width = media.size.width.clamp(0.0, AppLayout.maxAppWidth);

    final content = MediaQuery(
      data: media.copyWith(
        size: Size(width, media.size.height),
        // Large Android display sizes must not overflow the chrome; 0.9-1.3
        // still lets readable text grow.
        textScaler: media.textScaler.clamp(
          minScaleFactor: AppLayout.minTextScale,
          maxScaleFactor: AppLayout.maxTextScale,
        ),
      ),
      child: child ?? const SizedBox.shrink(),
    );

    if (media.size.width <= AppLayout.maxAppWidth) return content;

    return ColoredBox(
      color: const Color(0xFFE7E5EC),
      child: Center(
        child: SizedBox(
          width: width,
          height: media.size.height,
          child: DecoratedBox(
            decoration: BoxDecoration(
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withValues(alpha: .12),
                  blurRadius: 26,
                ),
              ],
            ),
            child: content,
          ),
        ),
      ),
    );
  }
}

/// Chooses between the first-run tour and the main app.
class AppEntry extends StatefulWidget {
  const AppEntry({super.key, this.initialAccount});

  final LocalAccount? initialAccount;

  @override
  State<AppEntry> createState() => _AppEntryState();
}

enum _Stage { welcome, onboarding, app, auth }

class _AppEntryState extends State<AppEntry> {
  // 1. Force the app to ALWAYS start at the welcome screen
  late _Stage _stage = _Stage.welcome;

  late LocalAccount? _account = widget.initialAccount;

  void _advance(_Stage stage) {
    setState(() => _stage = stage);
  }

  Future<void> _finishAuth(String email, String? name) async {
    final account = await LocalAccountStore().signedInAccount();
    if (!mounted) return;
    setState(() {
      _account = account;
      _stage = _Stage.app;
    });
  }

  @override
  Widget build(BuildContext context) {
    // 2. Helper function to decide where to go after Welcome/Onboarding
    void proceedAfterIntro() {
      if (_account != null) {
        _advance(_Stage.app); // Already logged in, go to dashboard
      } else {
        _advance(_Stage.auth); // Not logged in, go to auth
      }
    }

    switch (_stage) {
      case _Stage.welcome:
        return WelcomeScreen(
          onGetStarted: () => _advance(_Stage.onboarding),
          onSkip: proceedAfterIntro, // Use the helper function here
        );

      case _Stage.onboarding:
        return OnboardingScreen(
          onFinished: proceedAfterIntro, // Use the helper function here
          onSkip: proceedAfterIntro, // Use the helper function here
        );

      case _Stage.auth:
        return AuthScreen(onSignedIn: _finishAuth);

      case _Stage.app:
        return SnapFixShell(initialAccount: _account);
    }
  }
}

/// Bottom-navigation shell that owns the in-memory report list and the
/// signed-in account.
class SnapFixShell extends StatefulWidget {
  const SnapFixShell({super.key, this.initialAccount});

  final LocalAccount? initialAccount;

  @override
  State<SnapFixShell> createState() => _SnapFixShellState();
}

class _SnapFixShellState extends State<SnapFixShell> {
  final List<IssueReport> _reports = [];
  bool _isLoadingReports = true;

  final LocalAccountStore _store = LocalAccountStore();
  int _tab = 0;
  late LocalAccount? _account = widget.initialAccount;

  late final AppWebNotif _adminUpdates = AppWebNotif(
    owner: () => _account?.email,
    ticketIds: () => _reports.map((report) => report.id).toList(),
    onNewUpdate: _onAdminUpdate,
  );

  Timer? _bannerTimer;
  int _bannerSeq = 0;

  @override
  void initState() {
    super.initState();
    _adminUpdates.start();
    _loadReports();
  }

  @override
  void dispose() {
    _bannerTimer?.cancel();
    _adminUpdates.dispose();
    realtimeClient.disconnect();
    super.dispose();
  }

  /// Keeps the push channel on the same account as the report feed.
  void _connectRealtime() {
    final email = _account?.email.trim() ?? '';
    if (email.isEmpty) {
      realtimeClient.disconnect();
    } else {
      realtimeClient.connect(email);
    }
  }

  Future<void> _loadReports({bool showLoader = true}) async {
    final owner = _account?.email.trim().toLowerCase() ?? '';
    if (owner.isEmpty) {
      // Guests and signed-out users must never see another resident's reports.
      if (mounted) {
        setState(() {
          _reports.clear();
          _isLoadingReports = false;
        });
      }
      return;
    }

    if (showLoader && !_isLoadingReports) {
      setState(() => _isLoadingReports = true);
    }

    try {
      final tickets = await TicketService.fetchTickets(userEmail: owner);

      final loadedReports = tickets.map((item) {
        final ticket = Map<String, dynamic>.from(item as Map);
        return IssueReport.fromJson(ticket);
      }).toList();

      if (!mounted) return;
      // The account may have changed while the request was in flight.
      if ((_account?.email.trim().toLowerCase() ?? '') != owner) return;

      setState(() {
        _reports
          ..clear()
          ..addAll(loadedReports);
        _isLoadingReports = false;
      });

      // Seed the watcher on the account's tickets right away; updates that
      // arrive after this pass are the ones that pop up.
      _adminUpdates.checkNow();

      // The API answered, so open the push channel for this account.
      _connectRealtime();
    } catch (error) {
      if (!mounted) return;

      setState(() {
        _isLoadingReports = false;
      });

      if (showLoader) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not load saved reports: $error')),
        );
      }
    }
  }

  Future<void> _open(Widget page) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));
    if (mounted) _loadReports(showLoader: false);
  }

  @override
  Widget build(BuildContext context) {
    final pages = [
      HomePage(
        reports: _reports,
        onReport: _showDetails,
        onCreate: () => _open(
          SubmitReportPage(
            onSubmitted: _addReport,
            accountEmail: _account?.email,
          ),
        ),
      ),
      ReportsPage(reports: _reports, onReport: _showDetails),
      const SizedBox.shrink(),
      UpdatesPage(reports: _reports, onReport: _showDetails),
      ProfilePage(
        account: _account,
        onAuth: _openAuth,
        onEdit: _editProfile,
        onLogout: _signOut,
        onProfileLoaded: (updated) => setState(() => _account = updated),
      ),
    ];

    return Scaffold(
      body: SafeArea(
        child: _isLoadingReports
            ? const Center(child: CircularProgressIndicator())
            : pages[_tab],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) {
          if (i == 2) {
            _open(
              SubmitReportPage(
                onSubmitted: _addReport,
                accountEmail: _account?.email,
              ),
            );
          } else {
            setState(() => _tab = i);
            _loadReports(showLoader: false);
          }
        },
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.home_outlined),
            selectedIcon: Icon(Icons.home),
            label: 'Home',
          ),
          NavigationDestination(
            icon: Icon(Icons.description_outlined),
            selectedIcon: Icon(Icons.description),
            label: 'Reports',
          ),
          NavigationDestination(
            icon: Icon(Icons.add_circle, size: 38, color: AppTheme.pink),
            label: 'Report',
          ),
          NavigationDestination(
            icon: Icon(Icons.notifications_none),
            selectedIcon: Icon(Icons.notifications),
            label: 'Updates',
          ),
          NavigationDestination(
            icon: Icon(Icons.person_outline),
            selectedIcon: Icon(Icons.person),
            label: 'Profile',
          ),
        ],
      ),
    );
  }

  void _addReport(IssueReport draft) {
    setState(() {
      _reports.insert(0, draft);
      _tab = 1;
    });

    _open(
      SubmittedReportPage(
        reportId: draft.id,
        onViewReports: () => Navigator.pop(context),
        onBackToHome: () {
          setState(() => _tab = 0);
          Navigator.pop(context);
        },
      ),
    );
  }

  void _openAuth() => _open(AuthScreen(onSignedIn: _onSignedIn));

  /// The auth pages pop themselves and persist the session, so the shell only
  /// has to re-read what storage holds. The welcome message is shown by
  /// LoginPage/SignupPage, which know which flow just finished.
  void _onSignedIn(String email, String? name) {
    _refreshAccount();
  }

  Future<void> _refreshAccount() async {
    final account = await _store.signedInAccount();
    if (!mounted) return;
    setState(() => _account = account);
    // Switching accounts must swap the report feed immediately.
    _loadReports(showLoader: false);
  }

  void _editProfile() {
    final account = _account;
    if (account == null) {
      _openAuth();
      return;
    }
    _open(
      ProfileEditPage(
        account: account,
        onSaved: (updated) => setState(() => _account = updated),
      ),
    );
  }

  Future<void> _signOut() async {
    // Ends the session but keeps the account registered on this device.
    await _store.signOut();
    if (!mounted) return;
    setState(() => _account = null);
    realtimeClient.disconnect();
    _loadReports(showLoader: false);
  }

  void _onAdminUpdate(String ticketId, ReportUpdate update) {
    if (!mounted) return;
    final report = _reports.where((r) => r.id == ticketId).firstOrNull;
    if (report == null) return;

    final seq = ++_bannerSeq;
    final messenger = ScaffoldMessenger.of(context);
    messenger.clearMaterialBanners();
    messenger.showMaterialBanner(
      MaterialBanner(
        backgroundColor: Colors.white,
        leading: const Icon(Icons.notifications_active, color: AppTheme.pink),
        content: Text(
          '${report.title}: ${AppWebNotif.describe(update)}',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
        ),
        actions: [
          TextButton(
            onPressed: () {
              messenger.hideCurrentMaterialBanner();
              _showDetails(report);
            },
            child: const Text('View'),
          ),
          TextButton(
            onPressed: messenger.hideCurrentMaterialBanner,
            child: const Text('Dismiss'),
          ),
        ],
      ),
    );

    _bannerTimer?.cancel();
    _bannerTimer = Timer(const Duration(seconds: 8), () {
      if (!mounted || seq != _bannerSeq) return;
      messenger.hideCurrentMaterialBanner();
    });

    // Refresh so Reports, Details, and the Updates feed show the new state.
    _loadReports(showLoader: false);
  }

  void _showDetails(IssueReport report) => _open(
    ReportDetailsPage(report: report, onDelete: () => _confirmDelete(report)),
  );

  Future<void> _confirmDelete(IssueReport report) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        icon: const Icon(Icons.delete_outline, color: AppTheme.pink, size: 35),
        title: const Text('Delete report?'),
        content: const Text(
          'Are you sure you want to delete this report? '
          'This action cannot be undone.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Keep report'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete report'),
          ),
        ],
      ),
    );

    if (yes != true) return;
    setState(() => _reports.removeWhere((r) => r.id == report.id));
    if (mounted) Navigator.pop(context);
  }
}
