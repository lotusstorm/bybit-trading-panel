export default defineNuxtRouteMiddleware((to) => {
  // Check if we are in the extension environment and trying to access /index.html
  if (to.path === '/index.html') {
    return navigateTo('/')
  }
})
